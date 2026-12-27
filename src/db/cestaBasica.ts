import { normalizeText } from '../lib/format.ts';
import type { Product, StockControlMethod, UnitCode } from '../types/domain.ts';
import { db } from './database.ts';

interface CestaItemSpec {
  id: string;
  name: string;
  categoryId: string;
  locationId: string;
  packageSize: number;
  unit: UnitCode;
  minStock: number;
  idealStock: number;
  controlMethod: StockControlMethod;
  isFavorite?: boolean;
  groupKey?: string;
}

export const CESTA_BASICA_ITEMS: CestaItemSpec[] = [
  // Mercearia
  { id: 'cb_arroz', groupKey: 'arroz', name: 'Arroz branco tipo 1', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 5, unit: 'kg', minStock: 2, idealStock: 5, controlMethod: 'auto', isFavorite: true },
  { id: 'cb_feijao', groupKey: 'feijao', name: 'Feijão carioca', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 1, unit: 'kg', minStock: 1, idealStock: 3, controlMethod: 'auto', isFavorite: true },
  { id: 'cb_acucar', groupKey: 'acucar', name: 'Açúcar refinado', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 1, unit: 'kg', minStock: 1, idealStock: 3, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_cafe', groupKey: 'cafe', name: 'Café torrado e moído', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 500, unit: 'g', minStock: 250, idealStock: 1000, controlMethod: 'auto', isFavorite: true },
  { id: 'cb_oleo', groupKey: 'oleo', name: 'Óleo de soja', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 900, unit: 'ml', minStock: 450, idealStock: 1800, controlMethod: 'percentage', isFavorite: true },
  { id: 'cb_macarrao', groupKey: 'macarrao', name: 'Macarrão espaguete', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 500, unit: 'g', minStock: 500, idealStock: 1500, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_farinha_trigo', name: 'Farinha de trigo', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 1, unit: 'kg', minStock: 1, idealStock: 2, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_farinha_mandioca', name: 'Farinha de mandioca', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 500, unit: 'g', minStock: 250, idealStock: 500, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_molho_tomate', name: 'Molho de tomate', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 300, unit: 'g', minStock: 300, idealStock: 1200, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_sal', name: 'Sal refinado', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 1, unit: 'kg', minStock: 1, idealStock: 1, controlMethod: 'binary', isFavorite: false },
  { id: 'cb_biscoito', name: 'Biscoito cream cracker', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 350, unit: 'g', minStock: 350, idealStock: 700, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_fuba', name: 'Fubá mimoso', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 500, unit: 'g', minStock: 500, idealStock: 1000, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_leite_po', name: 'Leite em pó', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 400, unit: 'g', minStock: 400, idealStock: 800, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_sardinha', name: 'Sardinha em lata', categoryId: 'cat_mercearia', locationId: 'loc_despensa', packageSize: 1, unit: 'un', minStock: 2, idealStock: 4, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_temperos', name: 'Alho e temperos básicos', categoryId: 'cat_mercearia', locationId: 'loc_armario', packageSize: 1, unit: 'un', minStock: 1, idealStock: 1, controlMethod: 'binary', isFavorite: false },

  // Frios e laticínios
  { id: 'cb_leite', groupKey: 'leite', name: 'Leite integral', categoryId: 'cat_frios', locationId: 'loc_despensa', packageSize: 1, unit: 'L', minStock: 4, idealStock: 12, controlMethod: 'auto', isFavorite: true },
  { id: 'cb_manteiga', name: 'Manteiga ou margarina', categoryId: 'cat_frios', locationId: 'loc_geladeira', packageSize: 500, unit: 'g', minStock: 250, idealStock: 500, controlMethod: 'percentage', isFavorite: false },
  { id: 'cb_mucarela', groupKey: 'mucarela', name: 'Muçarela fatiada', categoryId: 'cat_frios', locationId: 'loc_geladeira', packageSize: 500, unit: 'g', minStock: 200, idealStock: 1000, controlMethod: 'auto', isFavorite: true },

  // Hortifruti e Padaria
  { id: 'cb_ovos', groupKey: 'ovos', name: 'Ovos brancos', categoryId: 'cat_hortifruti', locationId: 'loc_geladeira', packageSize: 12, unit: 'un', minStock: 6, idealStock: 24, controlMethod: 'manual', isFavorite: true },
  { id: 'cb_pao', name: 'Pão de forma', categoryId: 'cat_padaria', locationId: 'loc_armario', packageSize: 1, unit: 'un', minStock: 1, idealStock: 2, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_batata', name: 'Batata', categoryId: 'cat_hortifruti', locationId: 'loc_despensa', packageSize: 1, unit: 'kg', minStock: 1, idealStock: 2, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_tomate', name: 'Tomate', categoryId: 'cat_hortifruti', locationId: 'loc_geladeira', packageSize: 1, unit: 'kg', minStock: 0.5, idealStock: 1.5, controlMethod: 'auto', isFavorite: false },
  { id: 'cb_banana', name: 'Banana', categoryId: 'cat_hortifruti', locationId: 'loc_armario', packageSize: 1, unit: 'dz', minStock: 0.5, idealStock: 1, controlMethod: 'manual', isFavorite: false },

  // Limpeza e Higiene
  { id: 'cb_sabao_po', name: 'Sabão em pó', categoryId: 'cat_limpeza', locationId: 'loc_servico', packageSize: 1.6, unit: 'kg', minStock: 0.8, idealStock: 1.6, controlMethod: 'percentage', isFavorite: false },
  { id: 'cb_detergente', name: 'Detergente líquido', categoryId: 'cat_limpeza', locationId: 'loc_servico', packageSize: 500, unit: 'ml', minStock: 500, idealStock: 1500, controlMethod: 'percentage', isFavorite: true },
  { id: 'cb_agua_sanitaria', name: 'Água sanitária', categoryId: 'cat_limpeza', locationId: 'loc_servico', packageSize: 2, unit: 'L', minStock: 1, idealStock: 2, controlMethod: 'percentage', isFavorite: false },
  { id: 'cb_sabonete', name: 'Sabonete', categoryId: 'cat_higiene', locationId: 'loc_banheiro', packageSize: 1, unit: 'un', minStock: 2, idealStock: 6, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_creme_dental', name: 'Creme dental', categoryId: 'cat_higiene', locationId: 'loc_banheiro', packageSize: 90, unit: 'g', minStock: 90, idealStock: 270, controlMethod: 'manual', isFavorite: false },
  { id: 'cb_papel_higienico', groupKey: 'papel_higienico', name: 'Papel higiênico', categoryId: 'cat_higiene', locationId: 'loc_banheiro', packageSize: 12, unit: 'rolo', minStock: 4, idealStock: 12, controlMethod: 'manual', isFavorite: true },
];

/**
 * Registers missing essential items from the Brazilian basic basket without overwriting
 * existing products or fabricating prices/stock levels.
 */
export async function registerCestaBasica(): Promise<number> {
  const existing = await db.products.toArray();
  const existingIds = new Set(existing.map((p) => p.id));
  const existingNames = new Set(existing.map((p) => normalizeText(p.name)));
  const now = new Date().toISOString();

  const toInsert: Product[] = [];

  for (const spec of CESTA_BASICA_ITEMS) {
    if (existingIds.has(spec.id) || existingNames.has(normalizeText(spec.name))) {
      continue;
    }
    toInsert.push({
      id: spec.id,
      groupKey: spec.groupKey,
      name: spec.name,
      categoryId: spec.categoryId,
      locationId: spec.locationId,
      packageSize: spec.packageSize,
      unit: spec.unit,
      unitsPerPackage: 1,
      currentStock: 0,
      minStock: spec.minStock,
      idealStock: spec.idealStock,
      controlMethod: spec.controlMethod,
      stockConfidence: 'unknown',
      lastUpdatedAt: now,
      isFavorite: Boolean(spec.isFavorite),
      autoReplenish: true,
      monitoringEnabled: true,
      createdAt: now,
    });
  }

  if (toInsert.length > 0) {
    await db.products.bulkPut(toInsert);
  }
  await db.settings.update('main', { cestaBasicaSeeded: true });
  return toInsert.length;
}
