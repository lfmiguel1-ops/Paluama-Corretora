#!/usr/bin/env bash
# TESTE de restauração: carrega um backup num banco TEMPORÁRIO e confere o conteúdo.
# Com o arquivo dos PDFs, também confere que cada PDF está íntegro e que nenhum PDF citado
# no banco está faltando. Não toca no banco em uso nem na pasta dos PDFs. Rode pelo menos uma vez por mês.
# Uso:
#   bash infra/scripts/restaurar-teste.sh backups/banco_AAAA-MM-DD_HHMMSS.dump [backups/arquivos_AAAA-MM-DD_HHMMSS.tar.gz]

set -euo pipefail
cd "$(dirname "$0")/../.."

DUMP="${1:?Informe o arquivo de backup. Ex.: backups/banco_2026-01-31_020000.dump}"
FILES="${2:-}"
[ -f "$DUMP" ] || { echo "Arquivo não encontrado: $DUMP"; exit 1; }
if [ -f "$DUMP.sha256" ]; then sha256sum -c "$DUMP.sha256"; fi
if [ -n "$FILES" ]; then
  [ -f "$FILES" ] || { echo "Arquivo não encontrado: $FILES"; exit 1; }
  if [ -f "$FILES.sha256" ]; then sha256sum -c "$FILES.sha256"; fi
fi

# shellcheck source=infra/scripts/lib-env.sh
source ./infra/scripts/lib-env.sh
USER_DB="$(env_get POSTGRES_USER paluama)"
TEST_DB="restauracao_teste_$(date +%s)"
TMP_DIR=""

cleanup() {
  docker compose exec -T db dropdb -U "$USER_DB" --if-exists "$TEST_DB" >/dev/null 2>&1 || true
  [ -n "$TMP_DIR" ] && rm -rf "$TMP_DIR"
  echo "Banco temporário e arquivos temporários removidos."
}
trap cleanup EXIT

echo "Criando banco temporário $TEST_DB..."
docker compose exec -T db createdb -U "$USER_DB" "$TEST_DB"

# --exit-on-error: qualquer erro faz o teste falhar (um backup "quase bom" não serve).
docker compose exec -T db pg_restore -U "$USER_DB" -d "$TEST_DB" --no-owner --exit-on-error < "$DUMP"

echo "Conferindo conteúdo restaurado:"
docker compose exec -T db psql -U "$USER_DB" -d "$TEST_DB" -c \
  "SELECT (SELECT count(*) FROM users) AS usuarios, (SELECT count(*) FROM document_versions) AS versoes_de_documentos, (SELECT count(*) FROM audit_logs) AS eventos_auditoria;"

if [ -n "$FILES" ]; then
  echo "Conferindo os PDFs..."
  TMP_DIR="$(mktemp -d)"
  tar -xzf "$FILES" -C "$TMP_DIR"

  # 1. Cada PDF tem o nome igual ao seu código de integridade (sha256): se o conteúdo mudou, o código não bate.
  BROKEN=0
  TOTAL=0
  while IFS= read -r -d '' f; do
    TOTAL=$((TOTAL + 1))
    expected="$(basename "$f" .pdf)"
    actual="$(sha256sum "$f" | cut -d' ' -f1)"
    if [ "$expected" != "$actual" ]; then echo "  DANIFICADO: ${f#"$TMP_DIR"/}"; BROKEN=$((BROKEN + 1)); fi
  done < <(find "$TMP_DIR" -type f -path '*/originais/*' -name '*.pdf' -print0)

  # 2. Todo PDF citado no banco restaurado existe no backup dos arquivos.
  MISSING=0
  while IFS= read -r key; do
    [ -z "$key" ] && continue
    if [ ! -f "$TMP_DIR/$key" ]; then echo "  FALTANDO: $key"; MISSING=$((MISSING + 1)); fi
  done < <(docker compose exec -T db psql -U "$USER_DB" -d "$TEST_DB" -At -c "SELECT storage_key FROM document_versions")

  echo "PDFs no backup: $TOTAL · danificados: $BROKEN · citados no banco e faltando: $MISSING"
  if [ "$BROKEN" -gt 0 ] || [ "$MISSING" -gt 0 ]; then
    echo "FALHA: o backup dos PDFs está incompleto ou danificado."
    exit 1
  fi
fi

echo "Restauração de teste concluída com sucesso."
