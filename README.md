# Compra Certa

Organize a despensa, monte a lista, compare ofertas e registre o que pagou no caixa. A casa compartilhada permite que duas pessoas vejam e editem a mesma lista, o estoque, as compras, os cupons com fotos, o histórico de preços e o orçamento.

## Usar a mesma casa em dois celulares

1. Abra o mesmo endereço do aplicativo nos dois celulares com internet. Se já tiverem dados, salvem uma cópia em **Configurações → Backup JSON** em cada aparelho.
2. No celular com a base que querem manter, abra **Configurações → Casa compartilhada → Criar casa com meus dados**. Toque em **Copiar código** e envie o código em particular.
3. No segundo celular, cole em **Código da casa** e toque em **Entrar na casa**. Crie a casa apenas uma vez. Entrar substitui os dados locais pelos da casa. Você pode baixar a cópia anterior em **Baixar dados anteriores deste celular** enquanto estiver conectado à casa.
4. Em **Integrantes da família**, toque em um nome para editar ou adicione outro integrante. Agora dá para dividir os itens da lista entre vocês.
5. Para testar, adicione um item em um aparelho e marque-o no outro. Com as telas abertas, a atualização deve aparecer em alguns segundos. O botão **Sincronizar** também permite conferir na hora.

**Guarde o código em particular.** Quem tiver o código pode ler e editar a casa inteira. O backup JSON não inclui esse código. Desconectar um aparelho mantém os dados atuais nele e não revoga o acesso de quem tiver o código. Baixe a cópia anterior antes de desconectar se quiser guardá-la.

## No mercado, com ou sem internet

- Antes de sair, abra a versão instalada ou publicada com internet e confirme que o aplicativo está pronto para uso offline. Os dados ficam no navegador de cada aparelho.
- Compare o preço por unidade, a quantidade de pacotes e o desembolso para levar o que precisa. O comparador aceita preço de clube, desconto na segunda unidade e promoções do tipo leve 3, pague 2.
- Registre o total pago mesmo se faltarem preços por item. Ao receber o cupom, vincule-o à compra correspondente para acertar as diferenças de preço e estoque.
- Ao voltar a ter internet, abra o aplicativo e confira o estado da sincronização. A leitura automática de cupons depende de internet. O tema, a posição na tela e os rascunhos de ofertas ficam em cada aparelho.
- Alterações independentes são combinadas. Se o mesmo dado mudar de formas incompatíveis, abra **Casa compartilhada** para baixar as duas versões e escolher qual manter. Quando há risco de duplicar uma compra ou movimentação de estoque, a escolha vale para a base inteira.

## Lançar uma compra pelo QR Code do DF

1. Abra **Registrar cupom**. Se já finalizou a lista no caixa, selecione a compra correspondente. Caso contrário, escolha **É outra compra · Registrar nova**.
2. Toque em **QR Code**. Enquadre o código da NFC-e inteira na câmera, escolha uma foto do código ou cole o link fiscal completo. A chave de 44 dígitos digitada sozinha abre o lançamento manual.
3. Confira produtos, associações com a despensa, unidades e total pago. Só confirme quando os valores estiverem corretos. A mesma chave não pode ser importada duas vezes.

A leitura do QR acontece no aparelho. Para consultar os itens, o aplicativo envia o código ao servidor, que consulta o visualizador da Receita do Distrito Federal por HTTPS. Mantenha o link da nota em particular.

Se a consulta automática falhar ou exigir verificação, o app tenta abrir a Receita do DF. Se necessário, toque em **Abrir nota na Receita do DF**. Faça a verificação e baixe o PDF da nota com os itens. Se a página não oferecer o arquivo, use **Imprimir → Salvar como PDF** no navegador. Volte a **Registrar cupom → Importar PDF da nota** e selecione o arquivo.

O leitor aceita um PDF de até 15 MB e 5 páginas, limitado a 5 partes renderizadas. Primeiro, tenta reconhecer o texto estruturado no próprio aparelho. Também é possível copiar a página completa e usar **Colar nota da Receita do DF**. Para um PDF digitalizado ou com formato diferente, confira as imagens e toque em **Interpretar com IA** para enviá-las ao Gemini pela integração já configurada no servidor. As imagens salvas entram na sincronização da casa. A leitura por IA requer internet e pode consumir a cota do projeto.

Confira as abreviações antes de registrar. O nome original fica visível. É possível escolher um produto da despensa ou editar o nome de um produto novo. Ao confirmar, o app guarda a associação para a próxima nota. Se a embalagem tiver outro tamanho, confira também a unidade antes de vincular.

Se a página não permitir copiar os itens, o formato não for reconhecido ou a nota for de outro estado, use **Fotografar** com o cupom inteiro e **Interpretar com IA**.

## Executar o projeto

Use Node.js 24 e Bun. Instale as dependências e inicie o servidor de desenvolvimento.

```sh
bun install --frozen-lockfile
bun run dev
```

Abra `http://localhost:3000`. Em desenvolvimento, o servidor usa a pasta local `.compra-certa/` se nenhum banco estiver configurado. Essa pasta e o arquivo `.env` ficam fora do Git. Use dados fictícios nos testes.

## Publicar com sincronização

Sirva o aplicativo e a API Express no mesmo domínio com HTTPS. A hospedagem precisa executar o servidor Node. Uma página estática ou o comando `vite preview` não oferece a API da casa.

- **PostgreSQL** — configure `DATABASE_URL` nos segredos do servidor. A conta precisa de permissão para criar a tabela `compra_certa_houses` no primeiro acesso e para consultar, inserir e atualizar registros. Configure backups do banco.
- **Alternativa para uma única instância** — defina `CC_DATA_DIR` com o caminho de um volume persistente e privado, fora da área pública. Use apenas um processo do servidor com esse volume. Se ambas as opções estiverem configuradas, PostgreSQL tem prioridade.
- **Leitura de cupons por IA** — configure `GEMINI_API_KEY` no servidor se quiser usar esse recurso. Mantenha credenciais, fotos e dados da família fora do repositório.

```sh
bun run lint
bun run test
bun run build
bun run start
```

O servidor usa `PORT` ou a porta 3000. Sem armazenamento configurado em produção, o uso individual continua disponível e a API da casa responde com erro 503. Para conferir o modo offline, teste a versão de produção em HTTPS ou em localhost.

### Como funciona a sincronização

Cada aparelho guarda a última versão sincronizada no IndexedDB. A API `/api/household` consulta a revisão da casa e só aceita uma gravação sobre a versão esperada. A tela ativa consulta atualizações a cada seis segundos e após mudanças locais. Uma gravação concorrente provoca nova tentativa com a versão mais recente.

O envio da base completa, incluindo fotos, tem limite de 40 MB por requisição. Se o limite for atingido, salve um backup e revise as fotos armazenadas. O servidor guarda os dados da casa e identifica a casa pelo hash do código. Trate o acesso ao banco e aos backups como privado.
