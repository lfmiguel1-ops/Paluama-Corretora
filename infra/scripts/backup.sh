#!/usr/bin/env bash
# Backup do banco de dados (e, a partir da Etapa 3, dos PDFs).
# Uso (na pasta do projeto, no servidor):  bash infra/scripts/backup.sh
# Copia o banco e os PDFs originais.
# Agende diariamente no cron, por exemplo às 2h:
#   0 2 * * * cd /opt/paluama-inteligencia && bash infra/scripts/backup.sh >> backups/backup.log 2>&1
#
# Variáveis opcionais:
#   BACKUP_DIR        pasta de destino local (padrão: ./backups)
#   BACKUP_KEEP_DAYS  dias de retenção local (padrão: 30)
# IMPORTANTE: copie a pasta de backups para OUTRO local (outro servidor ou armazenamento externo).

set -euo pipefail
cd "$(dirname "$0")/../.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

set -a
# shellcheck disable=SC1091
source ./.env
set +a

DB_FILE="$BACKUP_DIR/banco_${STAMP}.dump"
echo "[$(date -Is)] Iniciando backup do banco -> $DB_FILE"
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-paluama}" -d "${POSTGRES_DB:-paluama}" --format=custom --compress=6 > "$DB_FILE"

# Confere se o arquivo é um dump válido antes de considerar o backup concluído.
docker compose exec -T db pg_restore --list < "$DB_FILE" > /dev/null
chmod 600 "$DB_FILE"
sha256sum "$DB_FILE" > "$DB_FILE.sha256"
echo "[$(date -Is)] Backup do banco concluído ($(du -h "$DB_FILE" | cut -f1))."

# Arquivos PDF originais (pasta do servidor definida em STORAGE_HOST_DIR, padrão ./storage).
STORAGE_HOST_DIR="${STORAGE_HOST_DIR:-./storage}"
if [ -d "$STORAGE_HOST_DIR" ]; then
  FILES_ARCHIVE="$BACKUP_DIR/arquivos_${STAMP}.tar.gz"
  tar -czf "$FILES_ARCHIVE" -C "$STORAGE_HOST_DIR" .
  chmod 600 "$FILES_ARCHIVE"
  echo "[$(date -Is)] Backup dos arquivos concluído."
fi

# Remove cópias locais antigas.
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'banco_*' -o -name 'arquivos_*' \) -mtime +"$KEEP_DAYS" -print -delete
echo "[$(date -Is)] Fim."
