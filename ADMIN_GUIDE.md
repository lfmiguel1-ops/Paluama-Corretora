# Guia do administrador

## Biblioteca de documentos

Menu **Biblioteca** (administradores e gestores documentais).

**1. Catálogo** — cadastre seguradoras, ramos (com modalidades) e produtos. Para retirar um item de uso,
desmarque **Ativo** (nada é apagado).

**2. Enviar documento** — escolha seguradora, ramo, tipo e nome, informe a versão (como aparece no
documento) e anexe o PDF. Siga as orientações da própria tela (PDF com texto selecionável é o ideal).
Para atualizar um documento existente, abra-o e use **Enviar nova versão**: as versões anteriores ficam guardadas.

**Importar de um endereço (URL)** — em vez de anexar o arquivo, escolha **Endereço público (URL)** e cole o
link do PDF no site da seguradora. Se o link for de uma página, use **Verificar / procurar PDFs na página** e
escolha o arquivo certo. O PDF baixado passa pelo mesmo processamento e pela mesma revisão de um upload.
Só endereços públicos são aceitos (nada de rede interna, login ou senha).
Com **Avisar se o arquivo mudar no site** marcado, o sistema confere a origem toda segunda-feira às 6h.
Se o arquivo mudou, o documento ganha o aviso **Mudou na origem** (há um filtro na lista). Nada é trocado
sozinho: abra o documento, baixe a nova versão pela URL, revise e aprove. Em **Origens monitoradas** é
possível **Verificar agora** ou parar de monitorar.

**3. Processamento** — automático, em segundo plano. A tela se atualiza sozinha. O sistema recusa
arquivos corrompidos, com senha, com scripts ou repetidos, sempre explicando o motivo.

**4. Revisão** — confira o **Relatório de qualidade** e, em **Conferência lado a lado**, compare a página
original com o texto extraído. Páginas com alerta aparecem em amarelo (conferir) ou vermelho (problema
grave). Atenção especial a tabelas, valores em R$ e percentuais.

**5. Na consulta sem aprovação manual (simplificação de 22/12/2026)** — baixado e lido = válido.
Depois da leitura, o documento passa a valer nas respostas sozinho. Não entra só quando:
- a leitura teve **falha crítica** (aparece "Com problema na leitura": leia de novo ou envie um arquivo melhor);
- é um **PDF anexado** em que o nome da seguradora informada **não aparece no texto** (recusado: evita
  ligar o PDF da seguradora Y à seguradora X).
Leitura com ressalvas entra com um aviso nas observações. O mais recente de cada produto fica **vigente**;
os anteriores (até 5 anos) ficam como **histórico**, usados na pesquisa pela data da contratação.

Na tela do documento:
- **Remover da consulta**: quando o PDF não serve (manual, formulário, arquivo errado). Ele continua guardado.
- **Voltar para a consulta**: desfaz a remoção.
- **Ajustar vigência**: corrige as datas (ex.: PDF sem data no nome do arquivo).
- **Ler de novo**: refaz a extração; volta para a consulta sozinho se der certo.

**Fontes** (menu Biblioteca › Fontes) — informe só o **nome da seguradora** (o nome conhecido; se for
nova, é cadastrada na hora) e o **endereço da página** que lista as condições gerais (ou o **link direto de um PDF**, como faz a Allianz). Clique em
**Cadastrar e baixar**.
- **Ramo identificado sozinho** pelo endereço da página e pelos nomes dos PDFs. Ramos comuns
  (Residencial, Automóvel, Empresarial, Condomínio, Vida, Veraneio) são cadastrados na hora, com o nome
  certo. Se não identificar, a tela avisa **"Não consegui identificar o ramo desta página"**: escolha o
  ramo na lista ou cadastre um novo (Configurações › Ramos e seguradoras). Nada é baixado até escolher.
- **Trava de origem**: o site de uma seguradora fica ligado a ela. Cadastrar a página desse site com
  outra seguradora é recusado; links de PDF de outros sites na página são ignorados.
- Todos os PDFs com **até 5 anos** são baixados; os com **mais de 5 anos** só aparecem listados.
- Toda **segunda-feira às 6h** a página é relida: PDFs novos são baixados e administradores e gestores
  recebem um e-mail informativo. PDF alterado no mesmo endereço vira a versão vigente depois de lido.
- PDF que falhou ao baixar: botão **Tentar de novo**.

**PDF anexado** — qualquer funcionário pode anexar um PDF pelo menu **Anexar PDF** (ex.: condições
recebidas do comercial da seguradora). O ramo pode ficar em branco (identificado pelo nome do arquivo).
Coordenadores recebem um e-mail informativo. Até 20 envios por pessoa por dia.

**6. Glossário** (Configurações › Glossário): ligue palavras do dia a dia aos termos das condições gerais
(ex.: *enchente* → alagamento, inundação, danos por água). Isso ajuda a busca a encontrar os trechos certos.
Os termos relacionados **não** são tratados como equivalentes nas respostas.

## Configurações (só administradores)

Menu **Administração › Configurações**.

- **Inteligência artificial**: modelo das respostas (Opus 5.5, mais preciso, ou Sonnet 5.5, metade do custo),
  modelo auxiliar, profundidade do raciocínio, trechos por pergunta, consultas por funcionário por dia
  (padrão 60) e teto de gasto mensal (padrão US$ 300; ao atingir, novas consultas com IA ficam bloqueadas
  até o mês seguinte). Vale a partir da próxima consulta.
- **Prazos de guarda (retenção)**: por quanto tempo guardar tentativas de login, auditoria (mínimo 1 ano),
  consultas, registros de e-mail, consumo da IA e histórico de processamento. **0 = guardar para sempre**
  (padrão para consultas e consumo da IA). A limpeza roda todo dia às 3h30. Documentos e PDFs nunca são
  apagados por esta rotina.
- **E-mail (SMTP)**: mostra se está configurado e permite **enviar um e-mail de teste para você mesmo**.
  Os dados do SMTP (inclusive senha ou segredo OAuth) ficam só no arquivo `.env` do servidor.
- **Segurança e envio de arquivos**: valores definidos no servidor (tamanho máximo de PDF, sessão, bloqueio de login).

Toda alteração fica na auditoria (sem senhas ou chaves).

## E-mail pelo Microsoft 365 (OAuth 2.0) — passo a passo do TI

A Microsoft não aceita mais senha no SMTP. O sistema entra com OAuth 2.0: um aplicativo registrado
pela empresa recebe da Microsoft um acesso temporário e envia **só pela caixa do sistema**.

1. **Entra ID › Registros de aplicativo › Novo registro**: nome "Central Paluama", só esta organização.
   Anote o **ID do aplicativo (cliente)** e o **ID do diretório (locatário)**.
2. **Permissões de API › Adicionar › APIs que minha organização usa › Office 365 Exchange Online ›
   Permissões de aplicativo › SMTP.SendAsApp** e clique em **Conceder consentimento do administrador**.
3. **Certificados e segredos › Novo segredo do cliente**. Copie o **Valor** (aparece uma vez só) e
   anote a data de vencimento (máximo 24 meses).
4. **Entra ID › Aplicativos empresariais** › "Central Paluama": anote o **ID do objeto** (é diferente
   do ID do objeto do registro).
5. No **Exchange Online PowerShell**:
   ```powershell
   Connect-ExchangeOnline
   New-ServicePrincipal -AppId <ID do aplicativo> -ObjectId <ID do objeto do passo 4>
   Add-MailboxPermission -Identity "caixa-do-sistema@paluama.com.br" -User <ID do objeto do passo 4> -AccessRights FullAccess
   Set-CASMailbox -Identity "caixa-do-sistema@paluama.com.br" -SmtpClientAuthenticationDisabled $false
   ```
   O último comando liga o SMTP só nessa caixa (o resto da empresa continua desligado).
6. No arquivo `.env` do servidor (`/opt/paluama-inteligencia/.env`), o próprio TI preenche:
   ```
   SMTP_HOST=smtp.office365.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=caixa-do-sistema@paluama.com.br
   SMTP_OAUTH_TENANT_ID=<ID do diretório>
   SMTP_OAUTH_CLIENT_ID=<ID do aplicativo>
   SMTP_OAUTH_CLIENT_SECRET=<valor do segredo>
   MAIL_FROM=Central de Inteligência Paluama <caixa-do-sistema@paluama.com.br>
   ```
   `SMTP_PASSWORD` pode ficar vazio. O remetente (`MAIL_FROM`) deve ser a mesma caixa.
7. Reinicie: `docker compose --profile caddy up -d` e use **Configurações › Geral › Enviar e-mail de
   teste** (a tela mostra "Login: OAuth 2.0"). Se falhar, a mensagem traz o motivo da Microsoft
   (ex.: `invalid_client` = segredo errado ou vencido).

**Manutenção:** antes do vencimento do segredo, crie um novo (passo 3), troque no `.env` e reinicie.
O segredo nunca deve ser enviado por chat ou e-mail.

## Relatórios

Menu **Administração › Relatórios** (administradores e gestores documentais). Escolha o período
(7, 30, 90 dias ou 12 meses).

- **Biblioteca**: documentos, aprovados, aguardando aprovação, erros, falhas críticas, mudanças na origem;
  por seguradora e por ramo.
- **Consultas**: total, respondidas, sem resposta nos documentos, com erro, funcionários que consultaram, por dia.
- **Perguntas sem resposta**: indicam documentos que faltam na biblioteca ou termos para o glossário.
  Aparecem **sem o nome** de quem perguntou.
- **Avaliações**: útil, não útil, incorreta (com os comentários das incorretas).
- **Custo da IA**: no período, no mês (com o teto), custo médio por resposta e por modelo. É uma estimativa
  pelos tokens; a fatura oficial está no painel da Anthropic.

## Perfis de acesso

| Perfil | Pode |
|---|---|
| **Administrador** | Tudo: usuários, documentos, parâmetros, relatórios, auditoria |
| **Gestor documental** | Cadastrar seguradoras, produtos e documentos; aprovar documentos; ver relatórios |
| **Funcionário** | Consultar documentos e usar o agente de IA |

As permissões são verificadas no servidor: esconder um botão não é a única proteção.

## Cadastrar um funcionário

**Administração › Usuários › Novo usuário.** Preencha nome, e-mail corporativo, departamento e
perfil. O funcionário recebe um convite por e-mail (válido por 72 h) para definir a própria senha.
Na lista, ele aparece como **Convite pendente** até ativar o acesso.

Se o e-mail não puder ser enviado, a tela mostra o link do convite para você copiar e entregar
por outro canal seguro (pessoalmente ou mensagem interna). Não publique o link.

## Importar vários funcionários (CSV)

**Usuários › Importar CSV.** No Excel, salve a planilha como **CSV** com as colunas:

```
nome;email;departamento;perfil
Maria Souza;maria@paluama.com.br;Comercial;Funcionário
```

Perfis aceitos: Administrador, Gestor documental, Funcionário (vazio = Funcionário).
O resultado mostra, linha a linha, quem foi criado, ignorado (já existia) ou teve erro.

## Reenviar convite

Abra o usuário (**Gerenciar**) › **Reenviar convite**. O link anterior deixa de valer.

## Alterar dados ou perfil

Abra o usuário › altere › **Salvar alterações**. O e-mail não pode ser alterado (identifica a conta);
para trocar, inative a conta antiga e cadastre a nova.

## Suspender, inativar, reativar

- **Suspender**: bloqueio temporário (afastamento, investigação).
- **Inativar**: desligamento.
- Em ambos, o acesso é **encerrado imediatamente** em todos os aparelhos e o histórico é preservado.
- **Reativar** devolve o acesso com a mesma senha.

Proteções: ninguém suspende a própria conta e sempre deve existir pelo menos um administrador ativo.

## Desligamento de funcionário (procedimento)

1. Assim que o desligamento for comunicado, **Inativar** a conta.
2. Conferir na **Auditoria** os últimos acessos, se necessário.

## Auditoria

**Administração › Auditoria** mostra os últimos 200 eventos: entradas, senhas erradas, bloqueios,
cadastros, alterações, suspensões e trocas de senha. Senhas e tokens nunca são registrados.

## Recomendações

- Use uma senha longa e exclusiva na sua conta de administrador.
- Mantenha pelo menos dois administradores ativos, para não depender de uma única pessoa.
- Revise a lista de usuários mensalmente.
