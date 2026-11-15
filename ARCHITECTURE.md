# Arquitetura

## Visão geral

```
Navegador ──HTTPS──▶ Proxy (Caddy ou Nginx) ──▶ app (Next.js, porta 3000, só local)
                                                   │
                                                   ├──▶ PostgreSQL 16 + pgvector (rede interna do Docker)
                                                   └──▶ SMTP corporativo (convites, recuperação de senha)

Etapa 3+: worker (OCR, extração, indexação) ◀── fila pg-boss no PostgreSQL
Etapa 4+: app/worker ──▶ API do Claude (Anthropic) e provedor de embeddings
```

- **Uma aplicação web** (`apps/web`) entrega as telas e a API. Roda como servidor Node.js
  autocontido (`output: "standalone"`) dentro de um contêiner Docker sem privilégios.
- **Banco de dados** PostgreSQL com a extensão pgvector (busca por significado, Etapa 4) e
  unaccent (busca textual sem acentos). Não é exposto à internet.
- **Proxy HTTPS** (Caddy com certificado automático, ou o Nginx já existente no servidor)
  é a única porta de entrada.
- **Processamento pesado** (OCR, extração de PDFs) ficará num serviço separado (`apps/worker`,
  Etapa 3), para nunca deixar o site lento.

## Estrutura de pastas

```
paluama-inteligencia/
├── apps/web/                 Next.js: telas + API
│   ├── src/app/(publico)/    Telas sem login: entrar, convite, recuperar senha
│   ├── src/app/(app)/        Telas com login: início, minha conta, administração
│   ├── src/app/api/auth/     Rotas de autenticação (Better Auth)
│   ├── src/lib/server/       Código só do servidor: auth, sessão, usuários, e-mail, auditoria
│   ├── src/lib/shared/       Regras usadas no servidor e na tela: permissões, senha, CSV
│   ├── src/components/ui/    Componentes visuais básicos
│   ├── scripts/              create-admin.mts (primeiro administrador)
│   └── tests/                unit/, integration/ (Vitest), e2e/ (Playwright)
├── packages/db/              Esquema Drizzle, cliente do banco e migrações SQL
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
| Fila no PostgreSQL (pg-boss, Etapa 3) | Um serviço a menos para instalar, monitorar e fazer backup |
| Imagem Debian (não Alpine) | Compatibilidade do módulo nativo Argon2 |
| Sem fontes externas | Nada é baixado de terceiros no navegador; funciona com CSP restrita |
