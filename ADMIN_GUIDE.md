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

**5. Decisão**
- **Aprovar para consulta**: informe a vigência (vigente, não confirmada ou histórico) e as datas.
  **Preencha sempre o início de vigência**: sem ele, a versão não entra na pesquisa pela data da
  contratação (usada pelo sinistro). O sistema sugere a data quando o documento a traz escrita
  (ex.: "Vigência a partir de 15/11/2026") — confira antes de aprovar.
  Se houver outra versão vigente do mesmo documento, marque a opção para torná-la *Histórico* — só quando
  esta versão de fato a substitui. A vigência da anterior passa a terminar na véspera do início desta.
- **Versões antigas para o sinistro**: envie as condições gerais anteriores (ex.: "documentos anteriores"
  no site da seguradora) como versões do mesmo documento, com as datas de vigência de cada uma, e aprove
  como *Histórico*. Elas só aparecem quando o funcionário informa uma data de contratação daquela época.
- **Rejeitar**: explique o motivo; a versão não será usada nas consultas.
- **Reprocessar**: refaz a extração; a versão volta para revisão.
- Documentos com **Falha crítica** não podem ser aprovados: envie um arquivo melhor.

Só versões **aprovadas** são usadas nas consultas.

**Antes de tudo, cadastre os ramos** em Biblioteca › Catálogo › Ramos e modalidades (ex.: Residencial,
Automóvel, Empresarial). Na lista de PDFs o ramo é escolhido numa lista fechada, sem digitar. Nomes
repetidos ou quase iguais são recusados. Ramo cadastrado depois também vale: os PDFs já listados recebem o
ramo na hora.

**Páginas das seguradoras (catálogo automático)** — em Biblioteca › Páginas das seguradoras, informe só
o **nome da seguradora** (o nome conhecido; se for nova, é cadastrada na hora, sem razão social) e o **endereço da página** que lista as condições gerais (ex.: a página do seguro
residencial da Porto). O sistema lê a página **sem baixar nada** e monta a **lista de disponibilidade**:
cada PDF com **ramo**, **produto** e **data**, lidos do nome do arquivo.
- Vêm **marcadas só as versões atuais** de cada produto. Versões anteriores de até 5 anos podem ser
  marcadas à mão (ex.: sinistro de apólice antiga).
- PDFs com **mais de 5 anos** só aparecem listados e **nunca são baixados**.
- PDFs **sem data** no nome vêm desmarcados, com aviso: confira antes de marcar.
- PDF sem ramo identificado aparece como **"A classificar"**: escolha o ramo na linha. Se o ramo não
  existir, cadastre-o no Catálogo com as **palavras que o identificam** no nome dos arquivos
  (ex.: Residencial → resid, residencia). Confira e corrija também o nome do produto, se precisar.
- Manuais, formulários e outros PDFs que não são condições gerais: marque e use **Tirar marcados da lista**.
- Clique em **Aprovar e baixar os marcados**. Os PDFs são baixados, guardados em seguradora › ramo ›
  produto e lidos. Os que saírem **"Apto" (sem ressalvas) são aprovados em seu nome** e passam a valer
  nas respostas (a mais recente fica vigente e encerra a anterior na véspera; uma versão antiga escolhida
  à mão entra como histórico). Os que tiverem ressalvas ficam **aguardando revisão**, como um envio comum.
- Toda **segunda-feira às 6h** a página é relida: PDFs novos entram na lista e administradores e gestores
  recebem e-mail. **Nada novo é baixado sem a sua aprovação na lista.** PDFs já baixados que mudarem no
  mesmo endereço viram nova versão aguardando revisão.

**PDF anexado por funcionário** — qualquer funcionário pode anexar um PDF pelo menu **Anexar PDF** (para coordenadores, fica na Biblioteca, junto de Documentos)
(ex.: condições recebidas do comercial da seguradora). Você recebe um e-mail; o arquivo fica
**aguardando revisão** e só vale nas respostas depois da sua aprovação (até 20 envios por pessoa por dia).

**6. Glossário** (Biblioteca › Glossário): ligue palavras do dia a dia aos termos das condições gerais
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
  Os dados do SMTP (inclusive a senha) ficam só no arquivo `.env` do servidor.
- **Segurança e envio de arquivos**: valores definidos no servidor (tamanho máximo de PDF, sessão, bloqueio de login).

Toda alteração fica na auditoria (sem senhas ou chaves).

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
