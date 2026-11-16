# Homologação — como testar o sistema com material real

A homologação confere, com documentos e perguntas reais da Paluama, se o sistema encontra o trecho
certo e se a resposta está correta, e quanto tempo e dinheiro cada pergunta custa. É a "régua" para
decidir entre usar o sistema **com IA (Claude)**, **sem IA** (só os trechos) ou, no futuro, **com IA local**.

## 1. Preencher a planilha de perguntas (quem atende clientes)

Copie `perguntas-modelo.csv` para `perguntas.csv` e abra no Excel. Apague as linhas de EXEMPLO.
Uma linha por pergunta; 20 a 30 perguntas, de seguradoras e ramos variados.

| Coluna | Obrigatória | O que escrever |
|---|---|---|
| numero | não | 1, 2, 3… |
| pergunta | **sim** | Como um funcionário perguntaria de verdade |
| ramo | **sim** | Exatamente como cadastrado no Catálogo (ex.: Empresarial) |
| seguradoras | não | Nomes como no Catálogo, separados por `/`. Vazio = todas |
| modo | não | `todas` (padrão), `comparar`, `uma` ou `clausula` |
| resposta_esperada | não, mas importante | A resposta correta, com a cláusula |
| deve_conter | não | Palavras que a resposta certa precisa ter, separadas por `/` |
| documento_esperado | não | Parte do nome do documento onde está a resposta |
| pagina_esperada | não | Página do PDF onde está a resposta |
| sem_resposta | não | `sim` quando os documentos NÃO trazem a resposta (o sistema deve dizer que não encontrou) |

Inclua também 3 a 5 perguntas cuja resposta **não** está nos documentos: o sistema precisa dizer que
não encontrou, em vez de inventar.

Salve como **CSV UTF-8 (separado por vírgulas ou ponto e vírgula)**. A planilha e os resultados
ficam só no servidor (não vão para o GitHub).

## 2. Rodar (no servidor, por quem cuida da instalação)

Coloque `perguntas.csv` na pasta `homologacao/` do servidor (ao lado deste arquivo). Na primeira vez,
libere a gravação dos resultados para o usuário do contêiner:

```bash
sudo chown -R 1001:1001 homologacao
```

Sem IA — só a busca, sem custo (mostra se o trecho certo aparece entre os 8 primeiros):

```bash
docker compose run --rm homologacao --planilha homologacao/perguntas.csv --email gestor@paluama.com.br --sem-ia
```

Com IA (cada pergunta tem custo; o teto mensal das Configurações continua valendo):

```bash
docker compose run --rm homologacao --planilha homologacao/perguntas.csv --email gestor@paluama.com.br
```

Comparar com o modelo mais barato, sem mexer nas Configurações:

```bash
docker compose run --rm homologacao --planilha homologacao/perguntas.csv --email gestor@paluama.com.br --modelo claude-sonnet-5-5
```

O e-mail é de um administrador ou gestor documental ativo; as consultas ficam no histórico dessa pessoa.

## 3. Ler os resultados

Cada rodada cria a pasta `homologacao/resultados/<data>-com-ia` (ou `-sem-ia`) com:

- **relatorio.html** — abra no navegador: resumo (acertos, documento/página certos, tempo, custo)
  e, para cada pergunta, resposta esperada × resposta do sistema, com as fontes.
- **resultado.csv** — abra no Excel. A coluna **avaliacao_humana** é preenchida por quem conhece o
  assunto: `correta`, `parcial` ou `incorreta`, com comentário.

A conferência automática só verifica situação, palavras-chave, documento e página. **Se a resposta
está correta quem decide é uma pessoa**: é essa avaliação que vale para aprovar o sistema.

## 4. Critérios sugeridos para aprovar (a definir com a diretoria)

- 90% ou mais das respostas avaliadas como `correta` ou `parcial`, e nenhuma `incorreta` grave
  (ex.: dizer que cobre quando o contrato exclui).
- 100% das perguntas sem resposta nos documentos tratadas como "não encontrado".
- Fontes com documento e página certos em 90% ou mais.
- Tempo médio e custo por pergunta aceitáveis para a diretoria.
