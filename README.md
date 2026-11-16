# Central de Inteligência em Seguros Paluama

Plataforma privada da Paluama Corretora de Seguros para consultar condições gerais e demais
documentos contratuais de seguradoras, com respostas em português fundamentadas nos documentos
aprovados e sempre com a fonte (documento, versão e página).

> **Situação atual: Etapa 6 (Administração) concluída.** Fundação, biblioteca, consulta com IA,
> compartilhamento e administração (relatórios, custos, configurações, retenção e importação por URL)
> estão prontos e testados. Próxima: Etapa 7 (Homologação com documentos e perguntas reais).

## Documentação

| Documento | Para quem | Conteúdo |
|---|---|---|
| [USER_GUIDE.md](USER_GUIDE.md) | Funcionários | Como entrar, trocar e recuperar a senha |
| [ADMIN_GUIDE.md](ADMIN_GUIDE.md) | Administradores | Cadastrar, importar, suspender usuários; auditoria |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Responsável pelo servidor | Instalação passo a passo, servidor de teste, backup, atualização |
| [homologacao/LEIA-ME.md](homologacao/LEIA-ME.md) | Quem testa o sistema | Planilha de perguntas reais, como rodar e ler o relatório de homologação |
| [SECURITY.md](SECURITY.md) | Todos | Como a plataforma protege acessos e dados |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Equipe técnica | Como o sistema é organizado |
| [DATABASE.md](DATABASE.md) | Equipe técnica | Tabelas e relacionamentos |
| [CLAUDE.md](CLAUDE.md) | Desenvolvimento | Decisões permanentes e regras do projeto |
| [CHANGELOG.md](CHANGELOG.md) | Todos | O que mudou em cada entrega e pendências |

## Começo rápido (desenvolvimento)

Requisitos: Node.js 22+, Docker e, para o processamento de PDFs, `qpdf`, `poppler-utils` e
`tesseract-ocr` com o idioma português (`tesseract-ocr-por`).

```bash
docker compose -f compose.dev.yaml up -d
```

```bash
npm install
```

```bash
cp .env.example apps/web/.env.local
```

Edite `apps/web/.env.local`: descomente `DATABASE_URL`, preencha `BETTER_AUTH_SECRET`
(`openssl rand -base64 32`), use `APP_URL=http://localhost:3000`, `SMTP_HOST=localhost` e `SMTP_PORT=1025`.

```bash
DATABASE_URL=postgres://paluama:dev_local_only@localhost:5432/paluama_dev npm run db:migrate
```

```bash
npm run admin:create -- --nome "Seu Nome" --email voce@paluama.com.br
```

```bash
npm run dev
```

Em outro terminal, o processamento de PDFs (inclua `STORAGE_DIR` no `apps/web/.env.local`):

```bash
npm run worker
```

Abra o link de convite exibido pelo comando `admin:create`, defina a senha e entre em
http://localhost:3000. Os e-mails enviados em desenvolvimento aparecem em http://localhost:8025.

## Testes

```bash
npm test
```

```bash
npm run build && npm run test:e2e
```

Os testes usam bancos próprios (`paluama_test` e `paluama_e2e`), nunca o de produção.
