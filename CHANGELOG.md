# Histórico de mudanças

## [0.7.0] — Etapa 7: Homologação (em andamento)

### Alterado (simplificação — aprovada em 22/12/2026)
- **Sem aprovação manual**: baixado e lido = vale na consulta. Só fica de fora o PDF com falha crítica
  na leitura e o PDF anexado em que o nome da seguradora não aparece no texto. Leitura com ressalvas
  entra com aviso. O mais recente de cada produto fica vigente; os anteriores, histórico. Na tela do
  documento: **Remover da consulta** / **Voltar para a consulta** / **Ajustar vigência** / **Ler de novo**.
- **Fontes**: cadastro só com seguradora + endereço. O **ramo é identificado sozinho** (endereço da
  página e nomes dos PDFs; ramos comuns cadastrados na hora com o nome certo). Se não identificar, a tela
  avisa e pede o ramo (ou o cadastro de um novo); nada é baixado antes disso. Todos os PDFs com até
  5 anos são baixados sem lista de aprovação; toda segunda os novos são baixados e a equipe recebe e-mail.
- **Trava de origem**: o site de cada seguradora fica gravado (`insurers.domains`, migração 0009). O site
  de uma seguradora não pode ser cadastrado para outra; links de PDF de outros sites são ignorados.
- **Anexar PDF**: ramo opcional (pelo nome do arquivo); entra direto se o nome da seguradora aparecer
  no texto.
- **Menu de 16 para 7 itens**: Consultas (Minhas / Da equipe), Documentos (com coluna Origem), Fontes,
  Anexar PDF, Usuários e Configurações (Geral, Ramos e seguradoras, Glossário, Relatórios, Auditoria).
- Testes: núcleo 128, site 128, navegador 23 (todos passando).

### Adicionado (e-mail com OAuth 2.0)
- SMTP do Microsoft 365 com OAuth 2.0 (`packages/core/src/smtp.ts`, usado pelo site e pelo worker):
  `SMTP_OAUTH_TENANT_ID`, `SMTP_OAUTH_CLIENT_ID`, `SMTP_OAUTH_CLIENT_SECRET`. Token pedido à Microsoft
  e renovado sozinho; recusado → pede outro. Usuário/senha continua valendo para outros servidores.
  Configurações mostram o tipo de login e o e-mail de teste mostra o motivo da falha. Passo a passo
  do TI no ADMIN_GUIDE.

### Adicionado (link direto de PDF)
- Fontes aceitam o endereço direto de um PDF (ex.: Allianz `.../Condicoes-Gerais-...Auto_01.2025.pdf`):
  baixa, identifica ramo e data pelo nome do arquivo e, toda segunda, pergunta ao site se o arquivo mudou
  (sem baixar de novo). Se a seguradora publicar a edição nova com outro nome, cadastre o link novo.
- Datas no formato mês.ano ("01.2025") reconhecidas no nome do arquivo.

### Corrigido (fila no servidor de produção)
- O servidor (Intel i3-2100, sem AVX2) calcula o índice ~40x mais devagar que uma máquina atual, e o
  cálculo ocupava todos os núcleos: o banco ficava sem vez e as conexões da fila caíam. Agora o índice usa
  2 núcleos (`EMBEDDING_THREADS`) e a fila espera até 30 s pela conexão.
- Pedidos repetidos de leitura se acumulavam (a fila não descarta repetidos com a política padrão) e
  faziam o worker reler PDFs já lidos. Agora a varredura não repete quem já está na fila e o worker
  descarta pedido de versão que não está esperando leitura.

### Corrigido
- Worker "unhealthy" e índice de busca que não avançava: as varreduras de 10 em 10 minutos se
  sobrepunham enquanto a indexação (lenta: ~2,5 s por trecho no servidor) ainda rodava, e só gravavam no
  fim. Agora: uma varredura por vez, gravação a cada 16 trechos, no máximo 160 por rodada, saúde
  respondendo desde a partida, e versões lidas antes da inclusão automática entram na consulta.

### Alterado (catálogo automático e reaproveitamento — aprovado em 21/12/2026)
- **Páginas das seguradoras viram catálogo automático**: o coordenador informa só a seguradora e o
  endereço. O sistema lê a página sem baixar nada e lista cada PDF com **ramo** (palavras-chave por ramo,
  editáveis no Catálogo), **produto** e **data** (lidos do nome do arquivo). Vêm marcadas só as versões
  atuais de cada produto; PDFs com **mais de 5 anos nunca são baixados**; sem data → desmarcado com aviso;
  sem ramo → "a classificar". Só depois da aprovação da lista os PDFs são baixados (fila do worker) e
  organizados em seguradora › ramo › produto. Testado com os nomes reais da página residencial da Porto.
- **Aprovação automática**: PDF baixado pela lista e lido sem ressalvas ("Apto") é aprovado em nome de
  quem aprovou a lista (a mais recente fica vigente e encerra a anterior; versão antiga escolhida à mão
  entra como histórico). Com ressalvas, fica aguardando revisão. Substitui as **regras** por página.
- Toda segunda, PDFs novos entram na lista e a equipe recebe e-mail; nada novo é baixado sem aprovação.

### Adicionado
- Seguradora informada só pelo **nome público** nas Páginas das seguradoras e no Anexar PDF: se ainda
  não existir, é cadastrada automaticamente (razão social e demais dados são opcionais, no Catálogo).
  Ramos e seguradoras com nome igual ou quase igual (acento, maiúscula, espaço ou erro de digitação
  de até 2 letras) são recusados. Ao cadastrar um ramo, os PDFs já listados nas páginas recebem o ramo
  na hora. Aprovar a lista com PDFs sem ramo não trava mais os demais: os sem ramo ficam na lista.
  Menu **Anexar PDF** junto de Documentos, na Biblioteca (funcionários continuam vendo no menu principal).
- Ajustes feitos pela TI direto no servidor, agora no código oficial e configuráveis pelo `.env`:
  `TRUSTED_ORIGINS` (outros endereços aceitos pelo login, ex.: Tailscale), `CADDY_BIND_IP`
  (endereço de rede em que o Caddy responde) e telas de login/área interna sempre geradas na hora.
- **Anexar PDF** (qualquer funcionário): o arquivo fica aguardando o coordenador, que recebe e-mail.
  Limite de 20 envios por pessoa por dia.
- **Reaproveitamento de respostas pela equipe**: mesma pergunta, mesmo escopo e biblioteca sem mudanças →
  a resposta anterior aparece na hora, **sem custo de IA** (botão "Perguntar de novo à IA" sempre
  disponível). Perguntas parecidas (por significado) são sugeridas antes de chamar a IA. Nova tela
  **Consultas da equipe**, com filtros e sem o nome de quem perguntou.
- Testes: classificação (32, com nomes reais da Porto), lista/download/aprovação automática (11),
  reaproveitamento (6), envio por funcionário (3) e 4 no navegador.
- **Pesquisa pela data da contratação/renovação da apólice** (campo opcional na consulta): cada documento
  é consultado só na versão vigente naquela data, inclusive versões já históricas; aviso quando a
  biblioteca não tem a versão da época (sem responder com outra) e quando há versões sem datas.
  A IA informa qual versão usou. Coluna `data_contratacao` na planilha de homologação.
- **Acompanhamento das páginas das seguradoras** (Biblioteca › Páginas das seguradoras): a página é lida
  toda segunda às 6h; a lista de PDFs fica no banco; primeira leitura não baixa nada; PDFs novos que
  batem com uma regra (texto do link/nome do arquivo) são baixados e ficam aguardando revisão; os demais
  ficam listados para o gestor; "mudou?" perguntado sem baixar (ETag/Last-Modified); e-mail para
  administradores e gestores. O gestor também pode baixar versões antigas da página (sinistro).
  Leitor de páginas aceita até 1.000 links (a página da Allianz tem 308).
- **Montagem Docker testada de ponta a ponta** (as 3 imagens + `compose.yaml`): banco, migrações,
  site e worker saudáveis; convite → senha → catálogo → PDF → processamento → aprovação → consulta;
  OCR em português e ferramenta de homologação dentro dos contêineres.
  Corrigido o que o teste revelou: `package-lock.json` fora de sincronia (`npm ci` falhava), compilação
  sem `.env` (a sessão passou a ler o pedido antes da configuração) e `npm run admin:create` que
  perdia os parâmetros `--nome`/`--email`.
- Aprovação sugere o **início de vigência** lido no próprio PDF; ao marcar a anterior como histórico, a
  vigência dela termina na véspera.
- A pesquisa em várias seguradoras considera **todas** as do ramo (antes: as 10 primeiras), com pelo menos
  3 trechos de cada; a IA responde sobre cada seguradora e, quando o trecho não é conclusivo, indica
  documento, página e cláusula para leitura.
- **Ferramenta de homologação** (`npm run homologacao` / `docker compose run --rm homologacao`): lê a
  planilha de perguntas reais (CSV do Excel), roda cada pergunta no sistema — com IA, com outro modelo
  (`--modelo`) ou sem IA (`--sem-ia`, sem custo) — e gera `relatorio.html` e `resultado.csv` com
  conferência automática (situação, termos-chave, documento e página), tempo e custo, e colunas para a
  avaliação humana. Teto mensal de gasto continua valendo.
- Planilha-modelo e guia em `homologacao/`; roteiro do servidor de teste no `DEPLOYMENT.md`.
- Testes: 12 novos (planilha, conferência, execução com e sem IA, relatório sem injeção de HTML).

### Corrigido (revisão externa do código, antes da produção)
- **Backup**: falhava ao ler o `.env` (o `MAIL_FROM` com espaços e `< >` quebrava o script) e podia
  não ter permissão na pasta dos PDFs. Agora lê só as variáveis necessárias, copia os PDFs de dentro do
  contêiner, confere o arquivo gerado, aceita cópia automática para outro local (`BACKUP_COPY_CMD`) e
  registra o último backup bem-sucedido. Testado no Docker (o script antigo falhava com o `.env` real).
- **Teste de restauração** confere também os PDFs: cada arquivo íntegro e nenhum citado no banco faltando.
- **Monitoramento**: worker fica `unhealthy` quando a fila para (documento parado há mais de 3 h) ou
  o disco dos PDFs passa de 90%, e avisa os administradores por e-mail (até 1 vez por dia).
  Novo `infra/scripts/verificar-saude.sh` para o cron/monitoramento da TI.
- **Páginas das seguradoras**: se a primeira leitura falhasse, a seguinte baixava todos os PDFs antigos
  como novos; agora a referência é a primeira leitura bem-sucedida. Sites que não informam se o
  arquivo mudou (sem ETag/Last-Modified) passam a ser conferidos baixando e comparando o conteúdo.
- **Data da contratação**: versão com vigência "não confirmada" deixou de ser apresentada à IA como
  vigente; o funcionário recebe aviso. A aprovação confere as datas junto com as já salvas.
- **Quarentena de PDFs**: arquivo ainda não verificado pelo worker (ou reprovado na verificação) não é
  entregue a ninguém, nem a gestores.
- **Resposta interrompida**: se a conexão cair no meio, o texto parcial (ainda não conferido) é
  descartado com aviso; durante a geração aparece "as referências são conferidas ao final".
- **Custo da IA**: a consulta não começa se o custo estimado passar do teto mensal; o consumo de
  respostas interrompidas passa a ser registrado (sem contar no limite diário do funcionário).
- **Instalação nova**: o worker cria a pasta dos PDFs ao conferir o disco (antes ficava "unhealthy" até o
  primeiro envio).
- **E-mail**: criptografia (STARTTLS) passa a ser exigida na porta 587 (`SMTP_REQUIRE_TLS`, padrão `true`).

## [0.6.0] — Etapa 6: Administração — 2026-11-15

### Adicionado
- **Relatórios** (administradores e gestores): biblioteca por seguradora e por ramo, pendências de aprovação,
  erros e falhas críticas, consultas por dia, perguntas sem resposta (sem o nome de quem perguntou),
  avaliações e respostas marcadas como incorretas, consumo e custo estimado da IA por modelo e etapa,
  comparação com o teto mensal. Filtro de 7, 30, 90 dias ou 12 meses.
- **Configurações** (só administradores): modelos e limites da IA, prazos de guarda dos registros,
  situação do SMTP com e-mail de teste e informações de segurança. Alterações auditadas.
- **Retenção configurável**: limpeza diária (3h30) de tentativas de login, auditoria (mínimo 1 ano),
  consultas, e-mails, consumo da IA e histórico de processamento. 0 = guardar para sempre.
- **Importação por URL pública** com proteção contra SSRF, escolha do PDF numa página da seguradora e
  **monitoramento semanal** da origem (aviso "Mudou na origem"; nada é substituído sozinho).
- Testes: 83 automáticos no site + 77 no núcleo (inclui 43 de proteção SSRF) e 17 no navegador.

## [0.5.0] — Etapa 5: Compartilhamento — 2026-11-15

### Adicionado
- **Copiar resposta** com pergunta, fontes completas (seguradora, produto, documento, versão, vigência,
  página física/impressa, seção) e o aviso de conteúdo gerado por IA.
- **Envio por e-mail** pelo SMTP corporativo: destinatários, assunto e mensagem; etapa de confirmação;
  até 5 destinatários e 30 envios por dia; falhas tratadas e registradas (`email_delivery_logs`).
- **Link interno** para uma resposta salva, aberto só por funcionários logados; pode ser desativado.
- **Imprimir / salvar em PDF** pelo próprio navegador (sem custo), com versão de impressão limpa.
- **Minhas consultas**: histórico pessoal com busca e página de cada consulta.
- Testes: 72 automáticos no site + 34 no processamento, e 14 no navegador.

## [0.4.0] — Etapa 4: Inteligência — 2026-11-15

### Adicionado
- Busca por significado **gratuita e local** (modelo multilingual-e5-base, 768 dimensões) com índice pgvector;
  vetores calculados pelo worker após a extração e, para pendentes, na varredura periódica.
- Busca híbrida: palavras (PostgreSQL, português) + significado, combinadas por RRF; só documentos aprovados;
  vigentes primeiro; históricos só sob pedido; cota por seguradora em comparações.
- Glossário de termos relacionados (Biblioteca › Glossário).
- Análise da pergunta (Claude Haiku 5.5): seguradoras citadas e termos técnicos para a busca.
- Respostas do Claude Opus 5.5 em tempo real, com as regras obrigatórias da especificação (seção 13),
  tabela comparativa, "Não identificado na documentação consultada" e pontos de atenção.
- Citações verificadas pelo servidor (identificadores inventados são removidos) e fontes completas com
  página física/impressa, seção e link para o PDF na página.
- Sem chave da API configurada, a consulta mostra os trechos encontrados (útil para testar a biblioteca).
- Registro de consumo e custo estimado por chamada; limite diário por funcionário e teto mensal.
- Avaliação das respostas pelos funcionários.
- Modelo de busca embutido nas imagens Docker (o servidor não depende do Hugging Face no dia a dia).

### Alterado
- Trechos menores (~220 palavras), que cabem inteiros no modelo de significado, e subitens numerados
  (ex.: "3.2 Alagamento e inundação") reconhecidos como subseções, o que deixa as citações mais precisas.

### Observado nos testes
- O modelo gratuito, sozinho, não relaciona bem palavras do dia a dia aos termos técnicos (ex.: "enchente" →
  "alagamento"). A busca híbrida, o glossário e a análise da pergunta compensam. Comparar com o Voyage AI
  na homologação, com documentos reais.

## [0.3.0] — Etapa 3: Biblioteca — 2026-11-15

### Adicionado
- Catálogo gerenciável pelo painel: seguradoras, ramos, modalidades e produtos (ativar/inativar).
- Documentos com várias versões; vínculo com vários produtos; tipos documentais previstos.
- Envio de PDF com orientações de qualidade, validação do formato real, limite de tamanho e
  **detecção de duplicados** (SHA-256); armazenamento privado do original.
- Worker de processamento em segundo plano (fila pg-boss): recusa PDFs corrompidos, com senha ou com
  conteúdo ativo; extrai texto por página; OCR em português nas páginas sem texto, com confiança.
- Alertas por página (sem texto, OCR fraco/crítico, valores com baixa confiança, possível tabela, ruído),
  número impresso da página, detecção de cláusulas/seções e trechos pesquisáveis (busca textual em português).
- Relatório de qualidade (Apto / Apto com ressalvas / Falha crítica).
- Revisão lado a lado (PDF original × texto extraído), aprovação com vigência, rejeição com motivo,
  reprocessamento, alteração de vigência e histórico de decisões. Nada é aprovado ou tornado "histórico"
  automaticamente.
- PDF servido só a usuários logados (funcionário: só versões aprovadas).
- Docker: imagem do worker com qpdf, poppler e Tesseract (português); pasta de PDFs incluída no backup.
- Testes: 81 automáticos (com PDFs de teste digital, digitalizado, ilegível, corrompido, com senha,
  com JavaScript e falso) e 9 no navegador.

### Alterado
- OCR feito com o Tesseract diretamente (o mesmo motor usado pelo OCRmyPDF), para obter a confiança de
  cada página e alimentar os alertas de revisão.
- Limite de tentativas de login por IP configurável (`AUTH_SIGNIN_RATE_LIMIT`, padrão 10 por minuto).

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
| Teste de envio real de e-mail (convites e respostas; hoje testado com servidor SMTP de teste). Enquanto isso, o painel mostra o link do convite para entrega manual | Dados do SMTP corporativo (ainda não disponíveis) |
| CSP com *nonce* (remover `'unsafe-inline'`) | Etapa 7 |
| Ver a importação por URL funcionando com os sites reais das seguradoras | Etapa 7, com endereços reais |
| Conferir a classificação automática (ramo, produto e data) com as páginas reais de cada seguradora; ajustar as palavras-chave dos ramos | Servidor no ar e lista de seguradoras/ramos |
| Testar o OCR com PDFs reais das seguradoras (hoje com amostras fictícias) | Amostra de 10 a 20 PDFs reais |
| Testar respostas reais do Claude (os testes automáticos usam IA simulada) | Chave da API configurada no servidor |
| Comparar o modelo gratuito com o Voyage AI | Homologação, com documentos e perguntas reais |
