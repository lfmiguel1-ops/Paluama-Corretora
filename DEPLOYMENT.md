# Implantação no servidor da Paluama

> A implantação em produção é a **Etapa 8** e só deve ser feita com autorização expressa.
> Este guia já fica pronto para que o servidor possa ser preparado e testado com antecedência.

## 0. Diagnóstico (somente leitura)

No servidor, na pasta do projeto:

```bash
bash infra/scripts/diagnostico-servidor.sh > diagnostico.txt
```

O arquivo mostra sistema, CPU, memória, disco, Docker, portas ocupadas, se há WordPress/Nginx
no mesmo servidor, firewall e DNS. Ele **não altera nada** e não contém senhas.

## Servidor de teste (Etapa 7 — Homologação)

Antes da produção, o sistema é instalado num **servidor de teste** (pode ser o mesmo servidor da
produção futura) para conferir tudo com documentos e perguntas reais. O passo a passo é o mesmo
deste guia, com estas diferenças:

1. **Endereço separado**: `sistema.paluama.com.br` (registro A no DNS), com HTTPS. O site
   institucional (WordPress) não é alterado: se ele estiver no mesmo servidor, use o Caso B do passo 4.
2. **Só 2 a 4 pessoas** cadastradas (quem vai testar). Nada de dados de clientes.
3. **Teto de gasto baixo** na IA: em Administração › Configurações (ex.: US$ 30 por mês) e também no
   Claude Console.
4. Rode o diagnóstico (passo 0) e envie o `diagnostico.txt` ao responsável pelo projeto antes de instalar.
5. Depois de carregar e aprovar os PDFs, siga `homologacao/LEIA-ME.md` para rodar as perguntas e
   gerar o relatório.

Ao fim da homologação, decide-se com a diretoria: aproveitar o servidor de teste como produção
(Etapa 8, com backup e endereço definitivo) ou apagar os dados de teste. Nada é apagado sem autorização.

## 1. Requisitos

> **Banco de dados:** o sistema usa **PostgreSQL 16 com pgvector**, que já vem dentro do Docker
> (serviço `db`). Um MySQL/PHP existente no servidor (ex.: do WordPress) **não é usado nem alterado**:
> os dois convivem, cada um isolado. MySQL não serve para o sistema (busca por significado, busca em
> português e fila de tarefas dependem do PostgreSQL).

| Recurso | Mínimo | Recomendado |
|---|---|---|
| Sistema | Ubuntu Server 22.04/24.04 ou Debian 12 | Ubuntu Server 24.04 LTS |
| CPU / Memória | 4 núcleos / 8 GB | 8 núcleos / 16–32 GB |
| Disco | 80 GB SSD livres para o sistema | 150–500 GB SSD NVMe |
| Software | Docker Engine + Docker Compose v2 | — |
| Rede | Portas 80 e 443 liberadas, SSH restrito | Firewall (UFW) + fail2ban |

## 2. DNS

Crie um registro **A** `sistema.paluama.com.br` apontando para o IP público do servidor.

## 3. Obter o código e configurar

```bash
sudo mkdir -p /opt/paluama-inteligencia && sudo chown "$USER" /opt/paluama-inteligencia
git clone <endereço-do-repositório> /opt/paluama-inteligencia
cd /opt/paluama-inteligencia
cp .env.example .env
chmod 600 .env
```

Edite o `.env` (por exemplo com `nano .env`) e preencha:

- `POSTGRES_PASSWORD`: gere com `openssl rand -base64 24`
- `BETTER_AUTH_SECRET`: gere com `openssl rand -base64 32`
- `APP_URL` / `APP_DOMAIN`: endereço definitivo
- `SMTP_*` e `MAIL_FROM`: dados do e-mail corporativo (conta remetente dedicada, ex.: `nao-responder@`)
- `ANTHROPIC_API_KEY`: chave da API do Claude (criada no Claude Console, platform.claude.com, com limite
  de gasto configurado lá; nunca envie a chave por chat ou e-mail). Sem ela, a consulta funciona só mostrando os trechos encontrados.

A montagem das imagens baixa uma vez o modelo gratuito de busca por significado (~280 MB) do Hugging Face;
depois disso o servidor não depende dele.

Crie a pasta privada dos PDFs (fora de qualquer pasta pública) com o dono usado pelos contêineres:

```bash
mkdir -p storage && sudo chown 1001:1001 storage && chmod 750 storage
```

## 4. Escolher o proxy HTTPS

**Caso A — servidor sem outro site (portas 80/443 livres):** use o Caddy incluído.

```bash
docker compose --profile caddy up -d --build
```

**Caso B — servidor já tem Nginx/Apache (ex.: WordPress):** não use o Caddy. Suba só a aplicação
e crie um **site novo** (outro domínio) no servidor web existente, sem mexer no site institucional:
Nginx → `infra/nginx.conf.example`; Apache → `infra/apache.conf.example`. Certificado via certbot.

```bash
docker compose up -d --build
```

**Acesso por outro endereço (ex.: Tailscale).** Se o sistema também for aberto por um segundo
endereço, informe-o no `.env` para o login aceitá-lo (senão aparece "Ação não permitida"):

```bash
TRUSTED_ORIGINS=https://paluama-server.SEU-TAILNET.ts.net
```

Para o Caddy responder só num endereço de rede do servidor (ex.: a rede interna, deixando a
porta 443 do Tailscale livre), use `CADDY_BIND_IP=192.168.x.x`. Vazio = todos os endereços.

Em ambos os casos o banco não fica acessível pela internet e a aplicação escuta só em `127.0.0.1:3000`.

## 5. Criar o primeiro administrador

```bash
docker compose run --rm migrate npm run admin:create -- --nome "Nome Completo" --email pessoa@paluama.com.br
```

O comando mostra um link de convite (válido por 72 h). Abra-o no navegador, defina a senha e entre.
Os demais usuários são cadastrados pelo painel **Administração › Usuários**.

## 6. Conferir

```bash
docker compose ps
curl -s https://sistema.paluama.com.br/api/auth/ok
```

O segundo comando deve responder `{"ok":true}`. O serviço `worker` (processamento de PDFs) deve
aparecer como `healthy` no `docker compose ps`.

## 7. Backup (obrigatório antes de liberar usuários)

```bash
bash infra/scripts/backup.sh
```

Agende o backup diário e a verificação de saúde de hora em hora (`crontab -e` de um usuário que
possa rodar `docker compose`):

```
MAILTO=ti@paluama.com.br
0 2 * * * cd /opt/paluama-inteligencia && bash infra/scripts/backup.sh >> backups/backup.log 2>&1
15 * * * * cd /opt/paluama-inteligencia && bash infra/scripts/verificar-saude.sh
```

O backup inclui o banco e a pasta `storage` (PDFs originais). A cópia dos PDFs é feita de dentro do
contêiner do worker, então funciona mesmo que o usuário do cron não tenha acesso à pasta `storage`.
O script não executa o `.env` (só lê `POSTGRES_USER` e `POSTGRES_DB`), então valores com espaços,
como `MAIL_FROM`, não o atrapalham.

`verificar-saude.sh` não imprime nada quando está tudo bem. Com problema (serviço parado ou
`unhealthy`, fila de processamento parada, último backup com mais de 26 h, disco acima de 90%),
imprime a lista e termina com código 1: o cron envia por e-mail (se o servidor tiver envio de e-mail
local e `MAILTO`) e ferramentas de monitoramento podem usar o código de saída. O worker também avisa
os administradores por e-mail (até 1 vez por dia) quando a fila para ou o disco dos PDFs passa de 90%.

**Copie a pasta `backups/` para outro local** (outro servidor ou armazenamento externo aprovado).
Um backup que fica só no mesmo disco não protege contra perda do servidor. Para automatizar, defina no
cron o comando de cópia, rodado ao fim de cada backup bem-sucedido. Exemplo com `rsync`:

```
0 2 * * * cd /opt/paluama-inteligencia && BACKUP_COPY_CMD='rsync -a backups/ backup@outro-servidor:/backups/paluama/' bash infra/scripts/backup.sh >> backups/backup.log 2>&1
```

Teste a restauração (não afeta o banco em uso nem os PDFs) pelo menos uma vez por mês, informando o
banco **e** os PDFs do mesmo backup. O teste confere que cada PDF está íntegro e que nenhum PDF citado
no banco está faltando:

```bash
bash infra/scripts/restaurar-teste.sh backups/banco_AAAA-MM-DD_HHMMSS.dump backups/arquivos_AAAA-MM-DD_HHMMSS.tar.gz
```

## 8. Atualizar para uma nova versão

```bash
cd /opt/paluama-inteligencia
bash infra/scripts/backup.sh
git pull
docker compose up -d --build
```

As migrações do banco rodam automaticamente (serviço `migrate`) antes de a aplicação subir.

## 9. Problemas comuns

| Sintoma | Verificação |
|---|---|
| Convites não chegam | Dados `SMTP_*` no `.env`; `docker compose logs app`. O painel mostra o link para copiar quando o e-mail falha |
| "Configuração inválida no .env" | Uma variável obrigatória está vazia; a mensagem diz qual |
| Certificado não emitido | DNS ainda não propagou ou portas 80/443 bloqueadas |
| Todos foram deslogados | `BETTER_AUTH_SECRET` foi alterado |
| Documento parado em "Recebido" | `docker compose logs worker`; o worker recoloca na fila a cada 10 min |
| Erro de permissão ao enviar PDF | Dono da pasta `storage` deve ser 1001:1001 (ver passo 3) |
| OCR muito lento | Aumente CPU ou ajuste `WORKER_CONCURRENCY` (1 documento por vez é o padrão) |
