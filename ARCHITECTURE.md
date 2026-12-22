# Arquitetura

## Visão geral

```
Navegador ──HTTPS──▶ Proxy (Caddy ou Nginx) ──▶ app (Next.js, porta 3000, só local)
                                                   │
                                                   ├──▶ PostgreSQL 16 + pgvector (rede interna do Docker)
                                                   └──▶ SMTP corporativo (convites, recuperação de senha)

app ──enfileira──▶ fila pg-boss (no PostgreSQL) ──▶ worker (qpdf, poppler, Tesseract)
app e worker ──▶ pasta privada de PDFs (STORAGE_DIR, fora da área pública)
app ──▶ API do Claude (Anthropic); busca por significado com modelo local (sem serviço externo)
app/worker ──▶ sites públicos das seguradoras (importação por URL, com proteção contra SSRF)
```

Tarefas agendadas do worker (fuso de São Paulo): leitura das páginas das seguradoras e verificação das
origens monitoradas (segunda, 6h; PDFs novos com até 5 anos, do site da própria seguradora, vão para a
fila de download e a equipe é avisada por e-mail via `@paluama/core/mailer`), download dos PDFs
(fila `baixar-pdfs-aprovados`, com inclusão automática na consulta após a leitura sem falha crítica) e
limpeza conforme os prazos de guarda (todo dia, 3h30).

- **Uma aplicação web** (`apps/web`) entrega as telas e a API. Roda como servidor Node.js
  autocontido (`output: "standalone"`) dentro de um contêiner Docker sem privilégios.
- **Banco de dados** PostgreSQL com a extensão pgvector (busca por significado, Etapa 4) e
  unaccent (busca textual sem acentos). Não é exposto à internet.
- **Proxy HTTPS** (Caddy com certificado automático, ou o Nginx já existente no servidor)
  é a única porta de entrada.
- **Processamento pesado** (validação, OCR, extração de PDFs) roda num serviço separado
  (`apps/worker`), para nunca deixar o site lento.

## Consulta com IA

1. A tela envia ramo, seguradoras, produto, tipo de consulta e pergunta para `POST /api/consultas`
   (login, permissão e origem conferidos no servidor). A resposta chega em tempo real.
2. Limites: consultas por funcionário/dia e teto de gasto mensal (`ai_usage_logs`).
3. **Análise da pergunta** (Claude Haiku 5.5): seguradoras citadas e termos técnicos para a busca.
4. **Busca híbrida** só em versões aprovadas (vigentes primeiro): textual + por significado (modelo local),
   glossário de termos relacionados, cota por seguradora em comparações.
5. Sem trechos → resposta "Não identificado na documentação consultada", sem gastar IA.
6. **Resposta** (Claude Opus 5.5) com as regras obrigatórias; cada trecho vai identificado como `[T1]…`.
7. **Citações validadas** pelo servidor; fontes (seguradora, produto, documento, versão, vigência, página
   física/impressa, seção) gravadas em `message_sources`; consumo e custo em `ai_usage_logs`.
8. Avaliação da resposta pelo funcionário (`answer_feedback`) para a homologação.

## Processamento de um PDF

1. **Envio** (site): extensão `.pdf`, assinatura `%PDF-`, tamanho máximo, hash SHA-256
   (duplicado é recusado), arquivo gravado em `STORAGE_DIR` e versão criada como *Recebido*.
2. **Fila**: o site enfileira `processar-documento` (pg-boss). Até 3 tentativas em caso de falha inesperada;
   a cada 10 min o worker recoloca na fila versões esquecidas.
3. **Worker**:
   - senha de abertura (`qpdf --requires-password`) → recusa;
   - integridade (`qpdf --check`) → corrompido é recusado;
   - conteúdo ativo (JavaScript, ações de abertura, arquivos embutidos), procurado no PDF descompactado → recusa;
   - páginas (`pdfinfo`), texto digital por página (`pdftotext -layout`);
   - páginas sem texto → imagem a 300 DPI (`pdftoppm`) → Tesseract em português, com confiança por página;
   - alertas por página: sem texto, OCR fraco/crítico, valores (R$/%) com baixa confiança, possível tabela, texto ruidoso;
   - número impresso da folha, quando diferente da posição física;
   - cláusulas/seções e subitens numerados (ex.: "3.2 Alagamento"); trechos de ~220 palavras (cabem inteiros
     no modelo de significado), com sobreposição, sem misturar seções, com páginas de início/fim;
   - vetores de significado de cada trecho (modelo local), calculados logo após a extração;
   - veredito: *Apto*, *Apto com ressalvas* ou *Falha crítica*; sem falha crítica, entra sozinho na
     consulta (`finalizePreApproval`; o mais recente vigente, os anteriores histórico; PDF anexado só se
     o nome da seguradora aparecer no texto).
4. **Conferência** (site): página original e texto extraído lado a lado; remover/voltar para a consulta,
   ajustar vigência ou ler de novo.

## Estrutura de pastas

```
paluama-inteligencia/
├── apps/web/                 Next.js: telas + API
│   ├── src/app/(publico)/    Telas sem login: entrar, convite, recuperar senha
│   ├── src/app/(app)/        Telas com login: início, minha conta, biblioteca, administração
│   ├── src/app/api/auth/     Rotas de autenticação (Better Auth)
│   ├── src/lib/server/       Código só do servidor: auth, sessão, usuários, e-mail, auditoria
│   ├── src/lib/shared/       Regras usadas no servidor e na tela: permissões, senha, CSV
│   ├── src/components/ui/    Componentes visuais básicos
│   ├── scripts/              create-admin.mts (primeiro administrador)
│   └── tests/                unit/, integration/ (Vitest), e2e/ (Playwright)
├── apps/worker/              Processamento em segundo plano (fila → processVersion)
├── packages/db/              Esquema Drizzle, cliente do banco e migrações SQL
├── packages/core/            Armazenamento, fila e processamento de PDF (+ PDFs de teste em tests/fixtures)
├── infra/                    Caddyfile, exemplo Nginx, scripts de backup e diagnóstico
├── .claude/skills/           Skills de apoio ao desenvolvimento
├── compose.yaml              Produção
├── compose.dev.yaml          Desenvolvimento (banco + Mailpit)
└── Dockerfile
```

## Fluxo de autenticação

1. Administrador cadastra o funcionário → `users` (sem senha) + `user_invitations` (hash do token, 72 h).
2. E-mail com link `/convite?token=…` → funcionário define a senha → `accounts` (hash Argon2id).
3. Login em `/entrar` → Better Auth valida senha → hook verifica bloqueio por tentativas e
   situação do usuário → cria sessão (`sessions`) e cookie `paluama.session_token` (HttpOnly,
   Secure em produção, SameSite=Lax).
4. Cada página interna chama `requireUser()`/`requirePermission()`, que relê usuário, perfil e
   situação **do banco** a cada requisição (sem cache em cookie). Suspender = sessões apagadas.

## Decisões técnicas e porquês

| Decisão | Por quê |
|---|---|
| Better Auth em vez de login "feito à mão" | Biblioteca madura, local, gratuita; reduz código próprio na área mais sensível |
| Sessões no banco, sem cache em cookie | Suspensão tem efeito imediato |
| Cache Components do Next 16 desligado | Todas as telas dependem do usuário; simplicidade de manutenção |
| Fila no PostgreSQL (pg-boss) | Um serviço a menos para instalar, monitorar e fazer backup |
| Tesseract direto (sem OCRmyPDF) | Mesmo motor de OCR, mas com confiança por página, que alimenta os alertas de revisão; menos dependências |
| Imagem Debian (não Alpine) | Compatibilidade do módulo nativo Argon2 |
| Sem fontes externas | Nada é baixado de terceiros no navegador; funciona com CSP restrita |
