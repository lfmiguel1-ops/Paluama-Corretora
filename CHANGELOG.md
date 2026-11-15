# Histórico de mudanças

## [0.2.1] — Ajustes da Etapa 2 — 2026-11-15

### Alterado
- Identidade visual oficial da Paluama: logotipo (com fundo transparente), ícone do navegador com o
  mascote, cores vermelho `#E2001A`, preto e branco nas telas e nos e-mails.
- Botões de ação perigosa (suspender) passam a ser contornados, para não se confundirem com o botão
  principal, que agora é vermelho.

### Removido
- Verificação em duas etapas (a pedido do responsável pelo projeto): telas, configuração, tabela
  `two_factors` e coluna `users.two_factor_enabled` (migração `0002_remover_duas_etapas`).

### Testes
- 38 unitários/integração e 6 no navegador, todos passando (o teste de 2 etapas deu lugar a um de troca
  de senha + auditoria).

## [0.2.0] — Etapa 2: Fundação — 2026-11-15

### Adicionado
- Projeto em monorepo (Next.js 16 + TypeScript + Tailwind; PostgreSQL 16 + pgvector; Drizzle ORM).
- Banco: usuários, sessões, credenciais, tokens temporários, 2 etapas, convites, tentativas de login,
  auditoria, configurações; migrações versionadas.
- Login por e-mail e senha (Better Auth), sem cadastro público; senhas com Argon2id.
- Convite por e-mail (72 h, uso único) para o funcionário definir a senha.
- Recuperação de senha por link temporário (30 min) que encerra as sessões antigas.
- Bloqueio após 5 senhas erradas (15 min) e limite de requisições por IP.
- Verificação em duas etapas (aplicativo autenticador + códigos de recuperação).
- Perfis Administrador, Gestor documental e Funcionário, verificados no servidor.
- Painel de usuários: cadastrar, importar CSV, editar, suspender, inativar, reativar, reenviar convite.
- Auditoria de acessos e ações administrativas.
- Telas responsivas (computador e celular) com identidade visual provisória.
- Script de criação do primeiro administrador.
- Docker (imagem de produção sem privilégios), Compose de produção e desenvolvimento, Caddy (HTTPS
  automático) e exemplo para Nginx existente.
- Scripts de diagnóstico do servidor (somente leitura), backup e teste de restauração.
- Testes: 39 unitários/integração (Vitest, banco real) e 6 de ponta a ponta no navegador (Playwright).
- Documentação: README, CLAUDE, ARCHITECTURE, DATABASE, SECURITY, DEPLOYMENT, guias de usuário e administrador.

## Pendências

| Item | Depende de |
|---|---|
| Teste de envio real de e-mail (hoje testado com servidor SMTP de teste) | Dados do SMTP corporativo |
| Construção e teste da imagem Docker num ambiente com Docker ativo | Servidor ou máquina com Docker (o ambiente de desenvolvimento atual não tem o serviço Docker) |
| Tabelas `roles`/`user_roles` substituídas por coluna `users.role` | Sua aprovação (ver DATABASE.md) |
| Enviar o código ao GitHub (`lfmiguel1-ops/Paluama-Corretora`) | Autorizar o acesso do Claude ao repositório |
| CSP com *nonce* (remover `'unsafe-inline'`) | Etapa 7 |
