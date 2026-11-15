# Guia do administrador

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
