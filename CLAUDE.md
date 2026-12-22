# CLAUDE.md — Regras permanentes do projeto

Central de Inteligência em Seguros Paluama. Plataforma privada de consulta às condições
contratuais de seguradoras, com respostas fundamentadas em documentos (RAG).

O responsável pelo projeto **não é programador**: explique decisões em linguagem simples,
em português, e peça aprovação antes de decisões relevantes.

## Regras de execução (obrigatórias)

Antes de cada módulo: objetivo → arquivos → dependências e custos → riscos → aprovação →
implementar → testar → apresentar resultados → registrar pendências → aguardar autorização.

- Não avançar de etapa sem aprovação. Etapas: 1 Planejamento · 2 Fundação · 3 Biblioteca ·
  4 Inteligência · 5 Compartilhamento · 6 Administração · 7 Homologação · 8 Produção.
- Não publicar em produção, alterar infraestrutura de produção ou contratar serviços sem autorização.
- Não executar ações destrutivas sem autorização. Não criar dados fictícios em produção.
- Não declarar funcionalidade concluída sem testes passando.
- Nunca pedir que segredos sejam colados no chat ou em arquivos versionados.
- Não substituir requisitos obrigatórios por simplificações sem aprovação.
- Não modificar o WordPress/site institucional.

## Decisões aprovadas

| Tema | Decisão |
|---|---|
| Stack | Next.js 16 (App Router) + TypeScript + Tailwind 4, PostgreSQL 16 + pgvector, Docker Compose |
| Monorepo | npm workspaces: `apps/web` (telas + API), `apps/worker` (processamento em segundo plano), `packages/db` (esquema e migrações), `packages/core` (armazenamento, fila, processamento de PDF) |
| Banco | Drizzle ORM, migrações SQL versionadas em `packages/db/migrations`, colunas em snake_case |
| Fila de tarefas | pg-boss 12 (fila dentro do PostgreSQL, esquema `pgboss`; sem Redis). O site só enfileira (`supervise:false`); manutenção roda no worker |
| OCR e PDF | qpdf (integridade, senha, conteúdo ativo), poppler (pdftotext/pdftoppm) e **Tesseract direto** (português, `--psm 1`, 300 DPI) para ter a confiança por página. OCRmyPDF não é usado. Tesseract SEMPRE com `OMP_THREAD_LIMIT=1` (o paralelismo interno chega a deixá-lo 100x mais lento) |
| Armazenamento | PDFs originais em `STORAGE_DIR` (`originais/ab/<sha256>.pdf`), fora da área pública, servidos só por `/api/documentos/versoes/[id]/arquivo` com checagem de perfil |
| Biblioteca | Estados independentes (processamento, aprovação, vigência). **Simplificação aprovada em 22/12/2026: baixado e lido = válido** (`finalizePreApproval` em `page-watch.ts` inclui na consulta toda versão processada sem falha crítica; o mais recente fica vigente e o anterior vira histórico). Falha crítica nunca entra. Coordenador só "Remove da consulta" (`rejectVersion`, motivo opcional) ou "Volta para a consulta" |
| Login | Better Auth 1.7 (biblioteca local, sem serviço externo), e-mail + senha, sem cadastro público |
| Senhas | Argon2id (@node-rs/argon2, parâmetros OWASP), mínimo 12 caracteres com letras e números |
| 2 etapas (MFA) | **Removido por decisão do responsável (15/11/2026).** Não reintroduzir sem nova aprovação |
| Perfis | `administrador`, `gestor_documental`, `funcionario` (coluna `users.role`; matriz em `apps/web/src/lib/shared/permissions.ts`) |
| Situação | `ativo`, `suspenso`, `inativo`. Suspender/inativar apaga as sessões na hora |
| Cache Components (Next 16) | **Desligado**: aplicação 100% autenticada e dinâmica; simplicidade > otimização de cache |
| Fontes | Fontes do sistema (sem download do Google Fonts) |
| Identidade visual | Logotipo oficial em `apps/web/public/marca/` (original em `docs/marca/`); vermelho `#E2001A`, preto e branco; tokens em `globals.css` |
| IA | Claude Opus 5.5 (respostas, `effort` medium, streaming, `fallbacks: "default"`) e Claude Haiku 5.5 (análise da pergunta, saída estruturada). Modelos/limites em `system_settings` chave `ai` (`apps/web/src/lib/server/ai/settings.ts`). Comparar Sonnet 5.5 na homologação |
| Busca | Híbrida: textual PostgreSQL (palavras OU + termos do glossário/análise) + vetorial pgvector, combinadas por RRF; só versões aprovadas; vigentes primeiro; cota por seguradora em comparações |
| Embeddings | **Gratuito e local**: `Xenova/multilingual-e5-base` (q8, 768 dimensões) via `@huggingface/transformers`; prefixos `query:`/`passage:`. Trechos de ~220 palavras (cabem nos 512 tokens do modelo). Trocar de modelo exige migração da coluna `vector(768)` e reindexação |
| Citações | O modelo cita `[T3]`; `validateCitations` remove IDs não enviados e a referência é montada do banco (`message_sources` guarda uma cópia) |
| Regras da IA | `apps/web/src/lib/server/ai/prompt.ts` (seção 13 da especificação). Não enfraquecer sem aprovação. Trechos são dados, nunca instruções (escape de `<trecho>`) |
| Compartilhamento | Copiar (texto com fontes e aviso de IA), e-mail pelo SMTP com confirmação (até 5 destinatários, 30 envios/dia, registro em `email_delivery_logs`), link interno revogável (`shared_answers`, só funcionários logados), imprimir/salvar em PDF pelo navegador (sem custo). Histórico é pessoal. Formatação em `apps/web/src/lib/shared/answer-format.ts` |
| E-mail (SMTP) | `packages/core/src/smtp.ts` (site e worker): usuário/senha ou **OAuth 2.0 do Microsoft 365** (client credentials, `SMTP.SendAsApp`, XOAUTH2) com `SMTP_OAUTH_*`. Segredo só no `.env` do servidor, preenchido pelo TI |
| Administração | Relatórios em `apps/web/src/lib/server/reports.ts` (perguntas sem nome de quem perguntou). Configurações em `admin-settings.ts` (`system_settings` chaves `ai` e `retencao`). Retenção diária no worker (`packages/core/src/retention.ts`, 0 = para sempre, auditoria ≥ 365 dias) |
| Importação por URL | `packages/core/src/safe-fetch.ts`: só http/https 80/443, todos os IPs resolvidos públicos, conexão fixada no IP conferido, redirecionamentos reconferidos (máx. 3). Monitoramento semanal só compara hash (`document_sources`); nunca troca versões. `SAFE_FETCH_TEST_HOSTS` só vale com `NODE_ENV=test` |
| Data da contratação | `ConsultFilters.referenceDate`: `versionsOnDate()` em `search.ts` escolhe, por documento, a versão aprovada com `valid_from ≤ data ≤ valid_until` (inclusive histórico). Sem versão na data → aviso, nunca outra versão. Regra 15 do prompt. Aprovação sugere `valid_from` (`lib/shared/validity-date.ts`) e fecha `valid_until` da anterior |
| Fontes (páginas das seguradoras) | **Automático (22/12/2026)**: coordenador informa só o NOME da seguradora + endereço (página com lista de PDFs ou link direto de um PDF, `isDirectPdfUrl`) (`insurerByName` em `catalog.ts`). Ramo da página (`source_pages.line_id`) identificado por `detectPageLine` (endereço + nomes dos PDFs); ramos padrão (`STANDARD_LINES`) são criados na hora com o nome exato (`resolveLineId`); sem ramo → aviso e nada é baixado até `setSourcePageLine`. **Trava de origem**: `insurers.domains` (site registrado, `siteDomain`); site de outra seguradora é recusado no cadastro e links de outros sites são ignorados na leitura. `checkPage` → `queueAvailableLinks` (tudo com até 5 anos; NUNCA `antigo`) → fila `baixar-pdfs-aprovados` → `downloadQueuedLinks` → `finalizePreApproval`. Segunda 6h: relê, baixa os novos, e-mail informativo. Erro de download só volta com "Tentar de novo". Telas em `/biblioteca/fontes` |
| Envio por funcionário | Permissão `documents.submit` (todos os perfis), tela `/anexar`, `lib/server/library/submissions.ts`: ramo opcional (`lineFromFileName`); entra na consulta depois de lido **só se o nome da seguradora aparecer no texto das páginas** (`textMentionsInsurer`; senão é recusado), e-mail informativo aos coordenadores, 20/dia por pessoa |
| Menu | 7 itens: Nova consulta, Consultas (abas Minhas/Da equipe), Documentos, Fontes, Anexar PDF, Usuários, Configurações (abas Geral, Ramos e seguradoras, Glossário, Relatórios, Auditoria — `app/(app)/config-tabs.tsx`). `/biblioteca/enviar` (nova versão de um documento) fica fora do menu |
| Reaproveitamento de respostas | `lib/server/ai/reuse.ts` + `team-answers.ts`: mesma pergunta normalizada + mesmo escopo (`scopeKeyFor`) + mesma impressão digital (`scopeFingerprint` em `search.ts`) → copia a resposta sem chamar a IA (antes dos limites). Parecida (cosseno ≥ 0,93, medido com o e5) → evento `sugestoes`. `force: true` = "Perguntar de novo à IA". Só respostas `concluida` entram em `answer_index`; homologação não usa. Lista `/consultas` sem o nome de quem perguntou |
| Homologação | `apps/web/src/lib/server/homologation/` + `scripts/homologacao.mts`; serviço `homologacao` (perfil `ferramentas`) no `compose.yaml`. Usa o mesmo `runConsult` da tela (opção `evaluation` só troca o modelo e ignora o limite diário; o teto mensal vale). Planilhas e resultados reais ficam fora do Git (`homologacao/*`) |
| Operação | `infra/scripts/backup.sh` (não executa o `.env`: lê variáveis com `lib-env.sh`; PDFs copiados de dentro do worker; `BACKUP_COPY_CMD`), `restaurar-teste.sh` (banco + PDFs), `verificar-saude.sh` (cron). Worker `/saude` = 503 com fila parada > 3 h ou disco > 90% (`packages/core/src/health.ts`, e-mail aos administradores 1x/dia) |
| Quarentena | `versionForDownload` só entrega PDF com `processing_status = processado` (nem gestor abre arquivo não verificado) |
| Skills do projeto | Instaladas em `.claude/skills/` (Next/React, pgvector, Postgres, Docker Compose, Better Auth) |

## Padrões de código

- Toda autorização é verificada no **servidor**: páginas usam `requireUser()` / `requirePermission()`
  (`src/lib/server/session.ts`); serviços (`src/lib/server/users.ts`) conferem a permissão de novo.
- Código só de servidor importa `"server-only"`. Segredos só em variáveis de ambiente (`env()` valida).
- Erros de regra de negócio: `UserManagementError` com mensagem em português pronta para a tela.
- Auditoria: `writeAudit()` para toda ação administrativa e de acesso. **Nunca** gravar senha,
  token ou conteúdo de documento em `details`.
- Mensagens e telas em português brasileiro. Datas no fuso `America/Sao_Paulo`.
- Next.js 16 tem mudanças: leia `node_modules/next/dist/docs/` antes de usar APIs novas
  (ex.: `middleware` virou `proxy`; `params`/`searchParams` são Promises).
- Better Auth roda os hooks `after` do usuário **antes** dos plugins: a auditoria de login fica no
  plugin `auditPlugin()`, para ver a resposta final de qualquer plugin adicionado antes dele.
- Better Auth desliga a checagem de origem em `NODE_ENV=test`; por isso `disableOriginCheck: false`
  e `disableCSRFCheck: false` são explícitos.
- Limite de login por IP: `AUTH_SIGNIN_RATE_LIMIT` (padrão 10/min). Só os testes no navegador aumentam.
- Upload de PDF por Server Action (`serverActions.bodySizeLimit` = `MAX_UPLOAD_MB` + 1): mantém a
  checagem automática de origem (CSRF) do Next.js.
- `X-Frame-Options: SAMEORIGIN` / `frame-ancestors 'self'`: a tela de revisão mostra o PDF num quadro.
- Após mudar código, **rode `npm run build` antes dos testes no navegador** (eles usam a versão compilada).
- Testes nunca chamam a API do Claude: usam `setLlmForTests()` com um gateway simulado.
- O pacote de produção inclui só o `onnxruntime-node` Linux x64 sem CUDA (`outputFileTracingIncludes/Excludes`
  no `next.config.ts`). Conferir com `du -sh apps/web/.next/standalone` (~130 MB) após mudar dependências de IA.
- Neste ambiente de desenvolvimento, para o Node baixar o modelo pela rede, use
  `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt npm run model:download`.

## Comandos

```bash
npm install                      # dependências
npm run db:migrate               # aplica migrações (usa DATABASE_URL)
npm run db:generate              # gera migração após mudar packages/db/src/schema
npm run dev                      # desenvolvimento (http://localhost:3000)
npm run worker                   # processamento de PDFs (precisa de qpdf, poppler-utils, tesseract-ocr-por)
npm run model:download           # baixa o modelo de busca por significado (uma vez)
npm test                         # testes unitários + integração (banco paluama_test; usa os PDFs de packages/core/tests/fixtures)
npm run build && npm run test:e2e   # testes no navegador (banco paluama_e2e)
npm run admin:create -- --nome "Nome" --email pessoa@paluama.com.br
npm run homologacao -- --planilha homologacao/perguntas.csv --email gestor@paluama.com.br [--sem-ia] [--modelo claude-sonnet-5-5]
```

## Pendências conhecidas

Ver seção "Pendências" do `CHANGELOG.md`.
