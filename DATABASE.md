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
| `roles` + `user_roles` | Coluna `users.role` com restrição | Os 3 perfis são fixos e cada pessoa tem um perfil; menos tabelas e menos chance de erro. Se no futuro houver perfis configuráveis, migra-se para tabelas próprias. **Aprovado em 15/11/2026.** |
| `password_reset_tokens` | `verifications` (da biblioteca de login) | Mesmo papel, com token gravado só como hash |
| — | `sessions`, `accounts`, `rate_limits`, `login_attempts` | Necessárias para sessões revogáveis e bloqueio de tentativas |
| Verificação em 2 etapas (tabela `two_factors`) | Removida na migração `0002_remover_duas_etapas` | Decisão do responsável pelo projeto |

## Tabelas da Etapa 3 (biblioteca)

### Catálogo

| Tabela | Finalidade | Campos principais |
|---|---|---|
| `insurers` | Seguradoras | nome (único, sem diferenciar maiúsculas), razão social, código SUSEP, site, ativo |
| `insurance_lines` | Ramos (Automóvel, Empresarial…) | nome (único), descrição, ativo |
| `insurance_modalities` | Modalidades de um ramo | ramo, nome (único dentro do ramo), ativo |
| `insurance_products` | Produto de uma seguradora num ramo | seguradora, ramo, modalidade, nome (único por seguradora+ramo), código, ativo |

Itens são **inativados**, nunca apagados (o banco impede apagar o que tem documentos ligados).

### Documentos

| Tabela | Finalidade | Campos principais |
|---|---|---|
| `documents` | Documento lógico | seguradora, ramo, modalidade, tipo (condições gerais, especiais, particulares, manual técnico, cláusula adicional, endosso padronizado, tabela de coberturas, complementar), nome, código, observações, quem cadastrou |
| `document_products` | Produtos a que o documento se aplica | documento, produto |
| `document_versions` | Cada arquivo enviado | versão, publicação, início/fim de vigência, origem (upload/URL), nome do arquivo, **SHA-256 (único: detecta duplicados)**, tamanho, páginas, caminho no armazenamento, **estado de processamento**, erro, tentativas, **qualidade** + relatório, **estado de aprovação** (quem/quando), **estado de vigência** |
| `document_pages` | Texto de cada página física | nº físico, nº impresso, texto, método (texto digital/OCR/vazia), confiança do OCR, alertas |
| `document_chunks` | Trechos para a busca | páginas de início/fim, seção/cláusula, cabeçalho de contexto, conteúdo, `search_vector` (busca textual em português, gerada pelo banco, índice GIN) |
| `document_processing_jobs` | Histórico de cada processamento | situação, início/fim, erro, etapas com tempos (sem conteúdo do documento) |
| `document_approvals` | Decisões de revisão | aprovado/rejeitado/reprocessar/histórico/vigência, comentário, quem, quando |

Restrições no banco: estados só aceitam os valores previstos; início de vigência ≤ fim.
A fila de processamento fica no esquema `pgboss`, criado e mantido pela biblioteca pg-boss.

| Sugerido no planejamento | Implementado | Motivo |
|---|---|---|
| `insurer_lines` | Relação derivada de `insurance_products` | Uma seguradora "atua" num ramo quando tem produto nele; evita duas fontes para a mesma informação |
| `document_sources` | Campos `source_type`/`source_url` na versão | Basta para o upload; a importação por URL (Etapa 6) pode ampliar |
| `glossary_terms` | Etapa 4 | Usado pela pesquisa |

## Tabelas da Etapa 4 (inteligência)

| Tabela | Finalidade | Campos principais |
|---|---|---|
| `document_chunks.embedding` | Vetor de significado do trecho | `vector(768)`, índice HNSW (distância de cosseno) |
| `glossary_terms` | Termos e termos relacionados (ampliam a busca; não são equivalentes) | termo (único), relacionados, observação, ativo |
| `conversations` | Cada consulta | funcionário, título, ramo, filtros usados |
| `messages` | Pergunta e resposta | papel, conteúdo, situação (concluída/sem evidência/erro/sem IA), modelo, dados da busca (trechos enviados, seguradoras sem documento, citações inválidas, avisos) |
| `message_sources` | Fontes citadas | rótulo (T1…), cópia de seguradora, produtos, documento, tipo, versão, vigência, páginas física/impressa, seção e trecho |
| `answer_feedback` | Avaliação da resposta | útil / não ajudou / incorreta, comentário |
| `ai_usage_logs` | Consumo da IA | operação, modelo, tokens (entrada, saída, cache), custo estimado (US$), situação, duração |

## Tabelas da Etapa 5 (compartilhamento)

| Tabela | Finalidade | Campos principais |
|---|---|---|
| `shared_answers` | Link interno de uma resposta | resposta, quem criou, quando, desativado em |
| `email_delivery_logs` | Cada envio por e-mail | resposta, quem enviou, destinatários, assunto, enviado/falhou, erro (o conteúdo não é guardado aqui) |

## Tabelas da Etapa 6 (administração)

| Tabela / campo | Finalidade |
|---|---|
| `document_sources` | Endereço público monitorado de um documento: ativo, última verificação, resultado (igual, alterado, erro), hash remoto, quando a mudança foi detectada |
| `document_versions.source_final_url` / `source_captured_at` | Endereço final (após redirecionamentos) e data da captura de versões importadas por URL |
| `system_settings` chave `ai` | Modelos, profundidade, trechos, limite diário e teto mensal da IA |
| `system_settings` chave `retencao` | Prazos de guarda em dias (0 = para sempre) |

Migração: `0006_importacao_url.sql`.

## Tabelas da Etapa 7 (acompanhamento das páginas)

| Tabela | Finalidade |
|---|---|
| `source_pages` | Página de condições gerais de uma seguradora: endereço, ativa, última leitura e erro |
| `source_page_rules` | Regra: PDFs da página cujo texto/nome contém o filtro viram versões de um documento |
| `source_page_links` | Cada PDF já visto na página: texto do link, situação (conhecido, novo, importado, ignorado, erro), versão criada, ETag/Last-Modified e hash para saber se mudou sem baixar |

Migração: `0007_acompanhamento_paginas.sql`.

## Catálogo automático e reaproveitamento (Etapa 7)

| Tabela / coluna | Finalidade |
|---|---|
| `insurance_lines.keywords` | Palavras que identificam o ramo no nome dos PDFs (além do nome do ramo) |
| `source_page_links.line_id` / `product_name` / `link_date` / `link_date_end` | Classificação automática de cada PDF (editável pelo coordenador antes de aprovar) |
| `source_page_links.status` | `disponivel`, `na_fila`, `importado`, `antigo` (mais de 5 anos, nunca baixado), `ignorado`, `erro` |
| `source_page_links.approved_by` | Quem aprovou o download na lista |
| `document_versions.pre_approved_by` / `pre_approved_at` | Aprovação automática após a leitura, se o resultado for "apto" |
| `messages.reused_from_message_id` | Resposta copiada de uma consulta anterior (sem chamar a IA) |
| `answer_index` | Respostas reaproveitáveis pela equipe: escopo, pergunta normalizada, vetor da pergunta (768) e impressão digital da biblioteca |

`source_page_rules` deixou de ser usada (mantida para não perder dados antigos).
Migração: `0008_catalogo_reaproveitamento.sql`. A pesquisa pela data da contratação usa as colunas
`valid_from`/`valid_until` já existentes em `document_versions`.

Os PDFs **não** ficam no banco: ficam numa pasta privada do servidor, nomeados pelo hash SHA-256.
