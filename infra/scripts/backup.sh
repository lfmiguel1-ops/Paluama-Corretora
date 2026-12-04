#!/usr/bin/env bash
# Backup do banco de dados e dos PDFs originais.
# Uso (na pasta do projeto, no servidor):  bash infra/scripts/backup.sh
# Copia o banco e os PDFs originais.
# Agende diariamente no cron, por exemplo às 2h:
#   0 2 * * * cd /opt/paluama-inteligencia && bash infra/scripts/backup.sh >> backups/backup.log 2>&1
#
# Variáveis opcionais:
#   BACKUP_DIR        pasta de destino local (padrão: ./backups)
#   BACKUP_KEEP_DAYS  dias de retenção local (padrão: 30)
#   BACKUP_COPY_CMD   comando opcional para copiar a pasta de backups para OUTRO local, rodado no fim.
#                     Ex.: BACKUP_COPY_CMD='rsync -a --delete backups/ backup@outro-servidor:/backups/paluama/'
# IMPORTANTE: copie a pasta de backups para OUTRO local (outro servidor ou armazenamento externo).

set -euo pipefail
cd "$(dirname "$0")/../.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# shellcheck source=infra/scripts/lib-env.sh
source ./infra/scripts/lib-env.sh
PGUSER_APP="$(env_get POSTGRES_USER paluama)"
PGDB_APP="$(env_get POSTGRES_DB paluama)"

DB_FILE="$BACKUP_DIR/banco_${STAMP}.dump"
echo "[$(date -Is)] Iniciando backup do banco -> $DB_FILE"
docker compose exec -T db pg_dump -U "$PGUSER_APP" -d "$PGDB_APP" --format=custom --compress=6 > "$DB_FILE"

# Confere se o arquivo é um dump válido antes de considerar o backup concluído.
docker compose exec -T db pg_restore --list < "$DB_FILE" > /dev/null
chmod 600 "$DB_FILE"
sha256sum "$DB_FILE" > "$DB_FILE.sha256"
echo "[$(date -Is)] Backup do banco concluído ($(du -h "$DB_FILE" | cut -f1))."

# Arquivos PDF originais. A cópia é feita DE DENTRO do contêiner do worker, que é o dono da pasta
# (usuário 1001): assim o backup funciona mesmo que o cron rode com um usuário sem acesso a ela.
FILES_ARCHIVE="$BACKUP_DIR/arquivos_${STAMP}.tar.gz"
docker compose exec -T worker tar -czf - -C /data/storage . > "$FILES_ARCHIVE"
tar -tzf "$FILES_ARCHIVE" > /dev/null
chmod 600 "$FILES_ARCHIVE"
sha256sum "$FILES_ARCHIVE" > "$FILES_ARCHIVE.sha256"
echo "[$(date -Is)] Backup dos arquivos concluído ($(du -h "$FILES_ARCHIVE" | cut -f1))."

# Remove cópias locais antigas.
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'banco_*' -o -name 'arquivos_*' \) -mtime +"$KEEP_DAYS" -print -delete
if [ -n "${BACKUP_COPY_CMD:-}" ]; then
  echo "[$(date -Is)] Copiando para outro local..."
  bash -c "$BACKUP_COPY_CMD"
  echo "[$(date -Is)] Cópia externa concluída."
fi

# Marca de sucesso (lida por verificar-saude.sh para avisar se o backup parar de rodar).
date -Is > "$BACKUP_DIR/ultimo-backup-ok"
echo "[$(date -Is)] Fim."
