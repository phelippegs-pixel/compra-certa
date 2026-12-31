import { GoogleGenAI } from '@google/genai';
import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { householdRouter } from './server/households.ts';
import { readDF } from './server/nfce.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
if (isProduction) process.env.NODE_ENV = 'production';

const parseReceiptRequestSchema = z.object({
  images: z
    .array(
      z.object({
        mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
        base64: z.string().min(32).max(8_000_000),
      }),
    )
    .min(1)
    .max(5),
  knownProducts: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        brand: z.string().optional(),
      }),
    )
    .max(200)
    .optional(),
});

const receiptResponseSchema = {
  type: 'object',
  properties: {
    supermarketName: { type: 'string' },
    cnpj: { type: 'string' },
    accessKey: { type: 'string' },
    purchaseDate: {
      type: 'string',
      description: 'Data da compra no formato AAAA-MM-DD se visível, senão vazio.',
    },
    totalAmount: { type: 'number' },
    discountTotal: { type: 'number' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rawName: { type: 'string' },
          suggestedProductName: { type: 'string' },
          matchedProductId: { type: 'string' },
          quantity: { type: 'number' },
          unit: {
            type: 'string',
            description: 'Uma das unidades: g, kg, ml, L, un, m, cm, rolo, dz',
          },
          unitPrice: { type: 'number' },
          discount: { type: 'number' },
          totalPrice: { type: 'number' },
          confidence: {
            type: 'string',
            description: 'high, medium ou low',
          },
        },
        required: [
          'rawName',
          'suggestedProductName',
          'quantity',
          'unit',
          'unitPrice',
          'discount',
          'totalPrice',
          'confidence',
        ],
      },
    },
    warnings: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['supermarketName', 'cnpj', 'accessKey', 'purchaseDate', 'totalAmount', 'items', 'warnings'],
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api/household', householdRouter());
  app.post('/api/receipts/df', express.json({ limit: '4kb' }), readDF);
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      receiptAiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/receipts/parse', async (req, res) => {
    const parsed = parseReceiptRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Envie de 1 a 5 imagens válidas (JPEG, PNG ou WebP) do cupom fiscal.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Adicione-a em Settings > Secrets para interpretar cupons automaticamente.',
      });
      return;
    }

    try {
      const productHints =
        parsed.data.knownProducts && parsed.data.knownProducts.length > 0
          ? `\nProdutos já cadastrados pela família (use matchedProductId apenas se houver correspondência clara):\n${parsed.data.knownProducts
              .map((p) => `- id="${p.id}" | nome="${p.name}"${p.brand ? ` | marca="${p.brand}"` : ''}`)
              .join('\n')}`
          : '';

      const prompt = [
        'Analise todas as fotos enviadas deste cupom fiscal / NFC-e brasileiro.',
        'Se houver múltiplas fotos de um mesmo cupom comprido, una os itens em uma lista única SEM duplicar linhas que se sobrepõem entre as imagens.',
        'Extraia: nome do supermercado, CNPJ, chave de acesso (44 dígitos se visível), data da compra (AAAA-MM-DD), descontos e valor total.',
        'Para cada item extraia o nome bruto abreviado do cupom (rawName), um nome legível sugerido em português (suggestedProductName), quantidade, unidade padronizada (g, kg, ml, L, un, m, cm, rolo, dz), preço unitário, desconto do item e preço total líquido.',
        'Defina confidence como "low" sempre que o texto estiver borrado, cortado ou duvidoso.',
        'Não invente valores. Se um campo não estiver legível, use string vazia ou 0 e registre um aviso em warnings.',
        productHints,
      ].join('\n');

      const inputBlocks = [
        ...parsed.data.images.map((img) => ({
          type: 'image' as const,
          mime_type: img.mimeType,
          data: img.base64,
        })),
        {
          type: 'text' as const,
          text: prompt,
        },
      ];

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: inputBlocks,
        system_instruction:
          'Você é um especialista em leitura de cupons fiscais e NFC-e brasileiros. Responda estritamente no esquema JSON solicitado, usando números decimais com ponto no JSON.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: receiptResponseSchema,
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({
          error: 'O serviço não retornou dados estruturados para este cupom. Tente tirar uma foto mais nítida.',
        });
        return;
      }

      const data = JSON.parse(rawText);
      res.json({ ok: true, receipt: data });
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Erro desconhecido ao processar o cupom.';
      console.error('Receipt parse error:', errMsg);
      res.status(502).json({
        error: 'Não foi possível interpretar o cupom fiscal agora. Suas imagens continuam salvas localmente para tentar novamente.',
      });
    }
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, process.env.CC_HOST || '0.0.0.0', () => {
    console.log(`Compra Certa server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
