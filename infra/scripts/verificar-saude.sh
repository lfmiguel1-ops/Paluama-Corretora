#!/usr/bin/env bash
# Verificação rápida do servidor, para o cron ou o monitoramento da TI.
# Sem problemas: não imprime nada e termina com código 0.
# Com problemas: imprime cada um e termina com código 1 (o cron envia a saída por e-mail se MAILTO
# estiver configurado; ferramentas de monitoramento podem usar o código de saída).
#
# Agende de hora em hora (crontab -e), por exemplo:
#   MAILTO=ti@paluama.com.br
#   15 * * * * cd /opt/paluama-inteligencia && bash infra/scripts/verificar-saude.sh
#
# Confere: contêineres no ar e saudáveis (site, worker, banco), worker com a fila andando,
# idade do último backup bem-sucedido e espaço em disco.

set -uo pipefail
cd "$(dirname "$0")/../.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
MAX_BACKUP_AGE_HOURS="${MAX_BACKUP_AGE_HOURS:-26}"
DISK_ALERT_PERCENT="${DISK_ALERT_PERCENT:-90}"
problems=()

for service in db app worker; do
  id="$(docker compose ps -q "$service" 2>/dev/null)"
  if [ -z "$id" ]; then problems+=("Serviço '$service' não está rodando."); continue; fi
  state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null)"
  case "$state" in
    "running healthy" | "running ") ;;
    *) problems+=("Serviço '$service' com estado: ${state:-desconhecido}.") ;;
  esac
done

# Diagnóstico do worker (fila parada, disco dos PDFs).
detail="$(docker compose exec -T worker node -e "fetch('http://127.0.0.1:3001/saude').then(r=>r.json()).then(j=>{if(!j.ok)console.log(j.problems.join('\n'))}).catch(e=>console.log('Worker não respondeu: '+e.message))" 2>/dev/null)"
if [ -n "$detail" ]; then while IFS= read -r line; do problems+=("Worker: $line"); done <<< "$detail"; fi

if [ -f "$BACKUP_DIR/ultimo-backup-ok" ]; then
  last="$(date -d "$(cat "$BACKUP_DIR/ultimo-backup-ok")" +%s 2>/dev/null || echo 0)"
  age_h=$(( ( $(date +%s) - last ) / 3600 ))
  if [ "$age_h" -ge "$MAX_BACKUP_AGE_HOURS" ]; then problems+=("Último backup bem-sucedido há $age_h horas (veja $BACKUP_DIR/backup.log)."); fi
else
  problems+=("Nenhum backup bem-sucedido registrado em $BACKUP_DIR (o cron do backup está agendado?).")
fi

used="$(df -P . | awk 'NR==2 {gsub("%","",$5); print $5}')"
if [ -n "$used" ] && [ "$used" -ge "$DISK_ALERT_PERCENT" ]; then problems+=("Disco do servidor com ${used}% de uso."); fi

if [ "${#problems[@]}" -gt 0 ]; then
  echo "Central de Inteligência Paluama — problemas encontrados em $(hostname) às $(date '+%d/%m/%Y %H:%M'):"
  for p in "${problems[@]}"; do echo "- $p"; done
  exit 1
fi
exit 0
