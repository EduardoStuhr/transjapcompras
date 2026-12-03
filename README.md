# Transjap Compras

Aplicação web instalável para solicitar e acompanhar compras. Supervisores enviam o orçamento pelo celular. O administrativo confere os dados, registra a decisão tomada no SAP e libera a compra depois de registrar o PC.

## Desenvolvimento local

Use Node.js 24, npm e um projeto Supabase separado para desenvolvimento. O aplicativo utiliza React, TypeScript e Vite. O PostgreSQL, a autenticação e o armazenamento privado são fornecidos pelo Supabase.

1. Instale as dependências com `npm ci`.
2. Copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com a URL e a chave **publicável** do projeto de desenvolvimento. Tudo que começa com `VITE_` é distribuído ao navegador.
3. Configure o banco e os usuários conforme a seção seguinte.
4. Execute `npm run dev` e abra o endereço indicado pelo Vite.

## Configurar Supabase

1. Em Authentication, desative a criação pública de contas e o login anônimo no projeto hospedado. Use o provedor de e-mail e senha. O arquivo `supabase/config.toml` também desabilita o cadastro no ambiente local do Supabase CLI.
2. Em uma instalação nova, aplique as migrações em `supabase/migrations/` pela ordem dos arquivos no SQL Editor ou use `supabase link --project-ref SEU_PROJETO` e `supabase db push`. A migração cria tabelas, políticas RLS, funções e o bucket privado `compras`.
3. Em Authentication → Users, crie as contas individuais com e-mail confirmado e senha entregue em canal privado. Crie inicialmente os dois supervisores e o administrativo. Copie o UUID de cada usuário para o SQL Editor e execute o modelo abaixo, substituindo os três parâmetros. Valores aceitos para o papel são `supervisor` e `administrativo`.

```sql
insert into public.profiles (id, name, role)
values ('<UUID do usuário>'::uuid, '<nome de exibição>', '<papel>');
```

Somente operadores com acesso administrativo ao projeto configuram perfis. A inclusão de contas, as senhas e a chave de serviço ficam fora do repositório.

## Utilização

- **Supervisor.** Entre na conta individual, toque em **Nova requisição**, digite as primeiras letras do fornecedor para selecionar uma sugestão ou informe o nome completo. Adicione as peças ou serviços com quantidade e valor unitário por item. O sistema calcula o subtotal e o total. Se quiser, anexe o orçamento em PDF ou imagem. O formulário preserva o rascunho e os anexos no IndexedDB do dispositivo, por usuário. A confirmação traz o número gerado pelo banco. Em **Minhas compras**, abra o registro para corrigir devoluções ou consultar a liberação. Use dispositivos individuais para rascunhos de documentos.
- **Administrativo.** Abra a requisição, inicie a análise e registre a SC criada no SAP. Registre a decisão do gestor. Em caso de aprovação, registre o PC e use **Liberar compra**. Uma correção ou recusa exige justificativa. O compartilhamento pelo WhatsApp começa somente quando o usuário aciona o botão.
- **Documentação.** Após a liberação, registre a nota fiscal, o boleto e o encaminhamento ao financeiro. O detalhe da requisição sinaliza divergências com o valor aprovado. Depois do registro fiscal, a requisição pode ser finalizada.
- **Relatórios.** Os filtros definem as linhas incluídas no CSV. A aba **Sem autorização** mantém as compras fora do procedimento em relatório próprio. Elas nunca entram no fluxo de liberação.
- **Notificações.** O sino abre as últimas 50 notificações da conta. O painel atualiza os dados ao abrir, ao recuperar conexão e a cada minuto enquanto estiver visível.
- **Instalação.** Abra a aplicação em HTTPS. No Chrome para Android, use a opção de instalar ou adicionar à tela inicial. No Safari do iPhone, use Compartilhar → Adicionar à Tela de Início. A primeira abertura exige conexão. Depois de carregar o aplicativo, o supervisor pode recuperar o formulário local e reenviar quando houver sinal.

## Permissões e integridade

As tabelas têm RLS e acesso direto de leitura limitado ao perfil. A gravação de requisições e transições ocorre por funções PostgreSQL que verificam o usuário autenticado, bloqueiam a linha e validam a versão e a etapa atual. A criação usa um UUID estável por rascunho e uma sequência de números gerada no banco. O mesmo envio confirmado retorna a mesma requisição.

Os orçamentos são visíveis ao supervisor responsável e ao administrativo. Dados e arquivos fiscais ficam restritos ao administrativo. O número de PC em preparação fica em uma tabela exclusiva do administrativo até a liberação. O histórico guarda a identificação do responsável no momento do evento.

O bucket limita tamanho (10 MiB) e tipos (JPEG, PNG, WebP e PDF). O cliente confere a assinatura dos arquivos e comprime imagens grandes. Cada objeto recebe um caminho exclusivo vinculado ao usuário e à requisição. Downloads exigem autorização e usam links temporários de 90 segundos. O service worker armazena somente os recursos estáticos do aplicativo. Um envio interrompido antes do registro pode deixar objetos privados sem vínculo. Para manutenção do bucket, remova pela API de Storage apenas objetos antigos sem linha correspondente em `request_attachments`, após descartar envios em andamento.

## Testes

```sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

Os testes SQL executam a migração em PostgreSQL via PGlite, com tabelas mínimas de Auth e Storage para simular os serviços internos do Supabase. Exercitam RLS, transições, duplicatas, valores fiscais e notificações. Os testes Playwright compilam uma versão de teste com API simulada e verificam seis larguras de tela, envio de imagem e PDF, rascunho, reenvio e cache da PWA. As contas e documentos de teste existem somente no ambiente de testes. Antes da entrada em produção, faça uma compra de homologação no Supabase de testes e valide câmera, instalação e compartilhamento em Android e iOS físicos.

## Prévia e produção no Cloudflare Pages

Conecte o repositório a um projeto Cloudflare Pages. Use a raiz do projeto, o comando `npm run build`, o diretório de saída `dist` e Node.js 24. Configure as duas variáveis publicáveis do Supabase nos ambientes de prévia e produção. Direcione as prévias a um projeto Supabase de homologação independente. O registro do service worker exige HTTPS ou localhost.

Selecione `main` como branch de produção e habilite prévias para branches de PR destinadas à homologação. O workflow do GitHub verifica a aplicação a cada PR. A publicação em produção depende da revisão e do merge pelo responsável.

## Sincronização e notificações por dispositivo

O sino abre a central e mostra a quantidade de avisos ainda não lidos. Em cada aparelho, entre na conta, abra o sino e escolha **Ativar notificações**. No iPhone, use o aplicativo adicionado à Tela de Início pelo Safari (iOS 16.4 ou superior). A entrega depende da permissão do sistema e do serviço push do navegador. A aprovação no SAP ainda exige o registro do PC e a liberação da compra.

Os eventos Realtime disparam novas consultas sob RLS. A aplicação também consulta ao recuperar o foco, a conexão e a cada 30 segundos em primeiro plano. O Service Worker mantém o shell para uso offline. As requisições e os documentos fiscais são consultados no servidor.

O supervisor recebe push somente quando a SC é registrada no SAP e enviada para aprovação e quando a compra é liberada após o registro do PC. A central de notificações mantém os avisos internos de sempre.

O ambiente hospedado usa a migração de notificações, a Edge Function `dispatch-push` e `supabase/setup/push.sql`. Em outro ambiente, gere um par VAPID P-256, grave as chaves base64url nas entradas de Vault indicadas no script, um token aleatório hexadecimal de 32 bytes e a URL HTTPS da função. Aplique o script no projeto correspondente. Preserve o mesmo par VAPID entre publicações. O cron verifica a fila a cada 15 segundos; a função autentica o despachante e processa um trabalho por aviso e dispositivo. Para diagnosticar, consulte os logs da função, o histórico do cron e a fila privada. Trabalhos com 10 tentativas ficam disponíveis para investigação.

Para homologação física, habilite push nas contas de supervisor e administrativo em aparelhos separados. Envie uma requisição, inicie a análise, registre a SC, aprove no SAP e depois registre o PC e libere a compra. Confira os dois pushes do supervisor com o app em segundo plano ou fechado. Toque em cada aviso para abrir a requisição e confira a central, o histórico e a sincronização das etapas.
