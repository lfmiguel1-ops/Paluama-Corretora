#!/usr/bin/env bash
# TESTE de restauração: carrega um backup num banco TEMPORÁRIO e confere o conteúdo.
# Não toca no banco em uso. Rode pelo menos uma vez por mês.
# Uso:  bash infra/scripts/restaurar-teste.sh backups/banco_AAAA-MM-DD_HHMMSS.dump

set -euo pipefail
cd "$(dirname "$0")/../.."

DUMP="${1:?Informe o arquivo de backup. Ex.: backups/banco_2026-01-31_020000.dump}"
[ -f "$DUMP" ] || { echo "Arquivo não encontrado: $DUMP"; exit 1; }
if [ -f "$DUMP.sha256" ]; then sha256sum -c "$DUMP.sha256"; fi

set -a
# shellcheck disable=SC1091
source ./.env
set +a
USER_DB="${POSTGRES_USER:-paluama}"
TEST_DB="restauracao_teste_$(date +%s)"

echo "Criando banco temporário $TEST_DB..."
docker compose exec -T db createdb -U "$USER_DB" "$TEST_DB"
trap 'docker compose exec -T db dropdb -U "$USER_DB" --if-exists "$TEST_DB" >/dev/null 2>&1; echo "Banco temporário removido."' EXIT

# --exit-on-error: qualquer erro faz o teste falhar (um backup "quase bom" não serve).
docker compose exec -T db pg_restore -U "$USER_DB" -d "$TEST_DB" --no-owner --exit-on-error < "$DUMP"

echo "Conferindo conteúdo restaurado:"
docker compose exec -T db psql -U "$USER_DB" -d "$TEST_DB" -c \
  "SELECT (SELECT count(*) FROM users) AS usuarios, (SELECT count(*) FROM audit_logs) AS eventos_auditoria;"
echo "Restauração de teste concluída com sucesso."
