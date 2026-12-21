# Segurança

## O que já está implementado (Etapa 2)

| Proteção | Como funciona | Testado |
|---|---|---|
| Sem cadastro público | A rota de cadastro está desligada; contas só são criadas por administradores | ✔ |
| Senhas | Argon2id (19 MiB, 2 iterações). Nunca em texto puro. Mínimo 12 caracteres com letras e números | ✔ |
| Convites | Token aleatório de 256 bits, guardado só como hash SHA-256, uso único, 72 h, revogado ao reenviar ou suspender | ✔ |
| Recuperação de senha | Link de uso único, 30 min, hash no banco, encerra todas as sessões; resposta igual para e-mail existente ou não | ✔ |
| Bloqueio por tentativas | 5 senhas erradas em 15 min bloqueiam a conta por 15 min (mesmo trocando de IP) + limite por IP | ✔ |
| Sessões | Cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção; validade de 12 h; relidas do banco a cada página | ✔ |
| Suspensão imediata | Suspender ou inativar apaga as sessões na hora e cancela convites pendentes | ✔ |
| CSRF | Checagem de origem nas rotas de login; Server Actions do Next.js também conferem a origem | ✔ |
| Permissões | Verificadas no servidor em toda página e em toda ação, não só escondendo botões | ✔ |
| Último administrador | O sistema impede suspender/rebaixar o último administrador ativo e a própria conta | ✔ |
| Auditoria | Logins, falhas, bloqueios, cadastros, alterações, suspensões, troca de senha | ✔ |
| Cabeçalhos HTTP | CSP restrita, `X-Frame-Options: DENY`, `nosniff`, HSTS em produção, sem `X-Powered-By` | ✔ |
| Banco não exposto | PostgreSQL só na rede interna do Docker; app publicada só em 127.0.0.1 | Config. |
| Contêiner | Aplicação roda com usuário sem privilégios | Config. |
| Segredos | Só em variáveis de ambiente (`.env`, fora do Git); validados na inicialização | ✔ |
| Telemetria | Desligada (Better Auth e Next.js) | Config. |
| SQL injection | Todas as consultas via Drizzle com parâmetros | Padrão |
| XSS | React escapa o conteúdo; e-mails escapam HTML; CSP como segunda barreira | Padrão |

## Biblioteca de documentos (Etapa 3)

| Proteção | Como funciona | Testado |
|---|---|---|
| Formato real | Além da extensão, o arquivo precisa começar com a assinatura `%PDF-` | ✔ |
| Tamanho | Limite configurável (`MAX_UPLOAD_MB`, padrão 100 MB) e de páginas (`MAX_PDF_PAGES`, padrão 2000) | ✔ |
| PDF corrompido | `qpdf --check`; recusado com explicação | ✔ |
| PDF com senha | Recusado (pede versão sem senha) | ✔ |
| Conteúdo malicioso | PDF descompactado e verificado: JavaScript, ações de abertura, arquivos embutidos e mídia são recusados | ✔ |
| Duplicados | SHA-256 único: o mesmo arquivo nunca entra duas vezes | ✔ |
| Armazenamento | Pasta privada fora da área pública, nome = hash, gravação atômica, proteção contra caminhos fora da pasta | ✔ |
| Acesso aos PDFs | Só por rota autenticada; funcionário só abre versão aprovada; sem cache; anônimo recebe 401 | ✔ |
| Quarentena | Arquivo ainda não verificado pelo worker, ou reprovado na verificação, não é entregue a ninguém (nem a gestores) | ✔ |
| Ferramentas externas | Executadas sem shell, com argumentos separados e limite de tempo | ✔ |
| Aprovação | Somente gestor documental/administrador; falha crítica não pode ser aprovada; nada vira "histórico" sozinho | ✔ |
| Auditoria | Envio, aprovação, rejeição, reprocessamento, vigência e catálogo | ✔ |

## Inteligência artificial (Etapa 4)

| Proteção | Como funciona | Testado |
|---|---|---|
| Somente documentos aprovados | A busca filtra aprovação, processamento, ramo e (salvo pedido) exclui versões históricas | ✔ |
| Citações verificáveis | Identificadores inventados pela IA são removidos; a referência vem do banco | ✔ |
| *Prompt injection* | Trechos marcados como dados; marcação não pode ser "fechada" pelo conteúdo; o modelo não tem ferramentas nem ações | ✔ |
| CSRF na consulta | A rota confere a origem da chamada; outro site recebe 403 | ✔ |
| Limites de custo | Consultas por funcionário/dia e teto mensal; consumo registrado por chamada | ✔ |
| Chave da API | Só no `.env` do servidor (`ANTHROPIC_API_KEY`), nunca no navegador nem no Git | Config. |
| Modelo de busca local | Os vetores de significado são calculados no próprio servidor (nenhum texto enviado a terceiros para isso) | ✔ |
| Envio à Anthropic | Somente os trechos relevantes (até 18) e a pergunta; a API comercial não usa os dados para treinar modelos | Política |

## Compartilhamento (Etapa 5)

| Proteção | Como funciona | Testado |
|---|---|---|
| Histórico pessoal | Cada funcionário só vê as próprias consultas | ✔ |
| Link interno | Exige login e perfil autorizado; nunca é público; quem criou pode desativar | ✔ |
| Envio criptografado | Na porta 587 a criptografia (STARTTLS) é exigida; sem ela o e-mail não sai (`SMTP_REQUIRE_TLS`) | ✔ |
| E-mail | Só o autor da consulta envia; confirmação antes do envio; até 5 destinatários; 30 envios/dia; envio registrado | ✔ |
| Conteúdo do e-mail | HTML vindo da resposta é neutralizado; leva fontes e o aviso de que foi gerado por IA | ✔ |

## Administração (Etapa 6)

| Proteção | Como funciona | Testado |
|---|---|---|
| Importação por URL (SSRF) | Só http/https nas portas 80/443, sem usuário/senha no endereço; o nome é resolvido e **todos** os IPs precisam ser públicos (bloqueia rede interna, localhost, 169.254.169.254 e faixas reservadas, inclusive IPv6 e IPs disfarçados); a conexão é feita no IP conferido (evita troca de DNS); cada redirecionamento é reconferido (máx. 3); limite de tamanho e de tempo | ✔ (43 testes) |
| Conteúdo baixado | Tratado como arquivo não confiável: mesmo processamento, verificação de PDF e revisão humana de um upload | ✔ |
| Monitoramento da origem | Só compara o hash; nunca substitui versões nem aprova nada sozinho | ✔ |
| Páginas das seguradoras | Mesma proteção de endereço (SSRF) na página e em cada PDF; a leitura nunca baixa PDF novo: só o que o coordenador aprova na lista (e nunca com mais de 5 anos, conferido de novo na hora do download). Aprovação automática só com leitura "apto" e em nome de quem aprovou a lista (que precisa continuar ativo com permissão de aprovar); senão fica aguardando revisão. "Mudou?" perguntado sem baixar (ETag/Last-Modified); arquivo alterado no mesmo endereço nunca é aprovado sozinho; aviso só para administradores e gestores | ✔ |
| PDF anexado por funcionário | Mesmas validações do envio (extensão, conteúdo PDF, tamanho, duplicado); entra aguardando revisão e em quarentena até ser processado; limite de 20 envios por pessoa por dia; auditoria `document.submit` | ✔ |
| Reaproveitamento de respostas | A lista da equipe não mostra quem perguntou; só respostas completas e com fontes; reaproveitamento só no mesmo escopo e com a biblioteca igual (impressão digital das versões aprovadas); a cópia vai para o histórico pessoal de quem pediu | ✔ |
| Configurações | Só administradores; validação de limites; senhas e chaves nunca aparecem na tela; alterações auditadas | ✔ |
| Relatórios | Administradores e gestores; perguntas listadas sem o nome de quem perguntou | ✔ |
| Retenção | Prazos configuráveis; auditoria guardada por pelo menos 1 ano | ✔ |

## O que nunca é registrado

Senhas, tokens de convite ou de recuperação e (a partir da Etapa 3) conteúdo de documentos.

## Melhorias planejadas

- Etapa 7: revisão de segurança completa e CSP com *nonce* (remover `'unsafe-inline'` de scripts).

> A verificação em duas etapas foi **retirada a pedido do responsável pelo projeto** (15/11/2026).
> A proteção de acesso passa a depender só da senha; por isso a regra de senha longa, o bloqueio
> por tentativas e a suspensão imediata são essenciais. Pode ser reativada no futuro, se desejado.

## LGPD

Dados pessoais tratados nesta etapa: nome, e-mail corporativo, departamento, IP e navegador
de acesso (finalidade: controle de acesso e auditoria). Acesso restrito a administradores.

## Como relatar um problema de segurança

Avise o administrador da plataforma diretamente (não por canais públicos).
