# Banco de dados

PostgreSQL 16 com as extensões `vector` (pgvector) e `unaccent`.
Esquema definido em `packages/db/src/schema/*.ts`; migrações SQL versionadas em
`packages/db/migrations/` (geradas pelo Drizzle e revisáveis).

- Gerar migração após alterar o esquema: `npm run db:generate`
- Aplicar migrações: `npm run db:migrate` (em produção: serviço `migrate` do Docker Compose)

## Tabelas da Etapa 2

### Acesso

| Tabela | Finalidade | Campos principais |
|---|---|---|
| `users` | Funcionários | nome, e-mail (único, minúsculo), departamento, `role`, `status`, `last_login_at`, criação |
| `accounts` | Credenciais | `provider_id = 'credential'`, `password` (hash Argon2id) |
| `sessions` | Sessões abertas | token (único), usuário, expiração (12 h, renovada com uso), IP, navegador |
| `verifications` | Tokens temporários (recuperação de senha) | identificador gravado como **hash SHA-256**, expiração 30 min |
| `rate_limits` | Limitador de requisições por IP | chave, contagem, último acesso |

Restrições: `users.role ∈ {administrador, gestor_documental, funcionario}`,
`users.status ∈ {ativo, suspenso, inativo}`, e-mail sempre minúsculo.

### Administração

| Tabela | Finalidade | Campos principais |
|---|---|---|
| `user_invitations` | Convites de acesso | `token_hash` (SHA-256, único), validade 72 h, aceito em, revogado em, criado por |
| `login_attempts` | Bloqueio após senhas erradas | e-mail, IP, sucesso, data (índice e-mail + data) |
| `audit_logs` | Trilha de auditoria | quem, ação, alvo, IP, navegador, detalhes (JSON, sem dados sensíveis), data |
| `system_settings` | Parâmetros ajustáveis pelo painel (Etapa 6) | chave, valor JSON |

## Diferenças em relação à lista sugerida no planejamento

| Sugerido | Implementado | Motivo |
|---|---|---|
| `roles` + `user_roles` | Coluna `users.role` com restrição | Os 3 perfis são fixos e cada pessoa tem um perfil; menos tabelas e menos chance de erro. Se no futuro houver perfis configuráveis, migra-se para tabelas próprias. **Sujeito à sua aprovação.** |
| `password_reset_tokens` | `verifications` (da biblioteca de login) | Mesmo papel, com token gravado só como hash |
| — | `sessions`, `accounts`, `rate_limits`, `login_attempts` | Necessárias para sessões revogáveis e bloqueio de tentativas |
| Verificação em 2 etapas (tabela `two_factors`) | Removida na migração `0002_remover_duas_etapas` | Decisão do responsável pelo projeto |

## Próximas etapas

Etapa 3: `insurers`, `insurance_lines`, `insurance_modalities`, `insurance_products`,
`insurer_lines`, `documents`, `document_products`, `document_versions`, `document_pages`,
`document_chunks`, `document_sources`, `document_processing_jobs`, `document_approvals`, `glossary_terms`.
Etapas 4–6: `conversations`, `messages`, `message_sources`, `answer_feedback`, `shared_answers`,
`email_delivery_logs`, `ai_usage_logs`.

Os PDFs **não** ficam no banco: ficam numa pasta privada do servidor, nomeados pelo hash SHA-256.
