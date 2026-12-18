# crm-imobiliario

CRM **open source** para corretores de imóveis e pequenas imobiliárias, rodando inteiro na **Cloudflare gratuita**: um Worker + um namespace KV. Sem Supabase, sem servidor, sem mensalidade — seus clientes ficam na sua própria conta Cloudflare.

## Veja como é

*As telas abaixo usam clientes fictícios de exemplo.*

**Funil de vendas** — interessados, visitas, propostas e fechados em colunas; arraste o cartão para mudar a etapa.

![Funil de vendas com cartões de clientes nas colunas interessado, visita, proposta e fechado](docs/imagens/funil-de-vendas.svg)

**Histórico completo do cliente** — cadastro, notas, atendimentos, visitas e propostas numa linha do tempo só.

![Cartão de cliente com o histórico completo aberto](docs/imagens/historico-do-cliente.svg)

**Busca, filtro e planilha** — encontre qualquer cliente e importe ou exporte contatos em CSV.

![Busca de clientes, filtro por etapa e botões de importar e exportar CSV](docs/imagens/busca-de-clientes.svg)

**Lembretes de follow-up** — para não esquecer de ligar para ninguém.

![Lembretes com data e botões de marcar feito ou excluir](docs/imagens/lembretes.svg)

## O que ele faz

- **Clientes interessados** com nome, WhatsApp, e-mail, imóvel de interesse, interesse, bairro desejado, faixa de preço, origem do contato e observações
- **Funil de vendas** em colunas: interessado → visita → proposta → fechado,
  com arrastar e soltar o cartão entre as colunas (ou pelo seletor no cartão)
- **WhatsApp no cartão e cadastro rápido**: botão que abre a conversa no WhatsApp do cliente (wa.me, com DDI 55 quando faltar) e botão “Novo contato do WhatsApp” para cadastrar nome + número em segundos, já na etapa interessado e com o primeiro contato no histórico.
- **Histórico completo por cliente**: linha do tempo com cadastro, atendimentos, visitas, notas e mudanças de etapa registradas automaticamente
- **Atendimentos e visitas** com data, tipo (atendimento, visita, ligação, WhatsApp, proposta) e anotação
- **Notas livres** por cliente, com data e hora
- **Importar e exportar contatos** em planilha CSV (aceita colunas em português, separador `;` ou `,`, e ignora duplicados)
- **Busca e filtro** por texto e por etapa do funil
- **Lembretes** de follow-up com data
- **Login de administrador** com senha criada no primeiro acesso (senha guardada com hash + salt; sessão de 7 dias)
- **Marca configurável**: nome exibido na tela e e-mail do administrador definidos no `wrangler.jsonc`

## Como instalar na Cloudflare gratuita

Você precisa de uma conta gratuita na [Cloudflare](https://dash.cloudflare.com/sign-up) e do [Node.js](https://nodejs.org) instalado no computador.

1. **Baixe o projeto** (botão *Code → Download ZIP* no GitHub, ou `git clone`) e entre na pasta:

   ```bash
   cd crm-imobiliario
   npm install
   ```

2. **Faça login na Cloudflare** pelo terminal:

   ```bash
   npx wrangler login
   ```

3. **Crie o banco de dados** (namespace KV) e copie o `id` que o comando mostrar:

   ```bash
   npx wrangler kv namespace create CRM_KV
   ```

4. **Configure o projeto**: abra o `wrangler.jsonc` e
   - cole o `id` do KV no lugar de `COLE_AQUI_O_ID_DO_KV`;
   - em `APP_NAME`, coloque o nome da sua marca (ex.: `"CRM da Minha Imobiliária"`);
   - em `ADMIN_EMAIL`, coloque o seu e-mail — só ele poderá criar a senha no primeiro acesso. Se deixar vazio, o primeiro e-mail informado vira o administrador; nesse caso, crie sua senha logo após publicar, antes de divulgar o endereço.

5. **Publique**:

   ```bash
   npm run deploy
   ```

   O comando mostra o endereço do seu CRM, algo como `https://crm-imobiliario.SEU-USUARIO.workers.dev`.

6. **Primeiro acesso**: abra o endereço, informe seu e-mail e crie sua senha (mínimo 6 caracteres). Pronto — cadastre o primeiro cliente ou importe uma planilha. Há um arquivo fictício de teste em [`exemplos/clientes-exemplo.csv`](exemplos/clientes-exemplo.csv).

> **Custo**: no plano gratuito da Cloudflare, Workers e KV atendem com folga o uso de um corretor ou pequena imobiliária. Não há cobrança automática: se um dia passar dos limites gratuitos, o serviço pausa em vez de cobrar.

> **Domínio próprio** (opcional): no painel da Cloudflare, em *Workers e Pages → crm-imobiliario → Configurações → Domínios e rotas*, você pode ligar um subdomínio seu, ex.: `crm.suaimobiliaria.com.br`.

> **Esqueceu a senha?** Apague a chave `auth:passwordHash` do namespace KV (painel da Cloudflare → *Armazenamento e bancos de dados → KV*) e abra o CRM: ele pedirá para criar uma senha nova. Clientes e lembretes ficam intactos.

## Desenvolvimento local

```bash
npm install
npm run dev     # roda localmente com KV simulado
npm test        # testes da API com KV simulado (não precisa de conta)
```

Estrutura do projeto:

```
src/worker.js    API e regras do CRM (Cloudflare Worker)
public/          interface (HTML, CSS e JavaScript puros, sem build)
test/test.mjs    testes automatizados da API
exemplos/        planilha CSV fictícia para testar a importação
docs/imagens/    prints de apresentação usados neste README
wrangler.jsonc   configuração da Cloudflare (nome, KV, marca, e-mail admin)
```

## Como colaborar

Contribuições são bem-vindas: correções, novas funções, tradução, documentação.

- Encontrou um problema ou tem uma ideia? Abra uma **issue** descrevendo o que aconteceu e o que você esperava.
- Quer implementar? Faça um **fork**, crie uma branch, rode `npm test` e abra um **pull request**. Veja o [CONTRIBUTING.md](CONTRIBUTING.md).

## Licença

[MIT](LICENSE) — use, modifique e distribua à vontade, inclusive comercialmente, mantendo o aviso de copyright.
