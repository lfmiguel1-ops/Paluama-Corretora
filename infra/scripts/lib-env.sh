# Funções comuns dos scripts de manutenção (usado com "source").
#
# Lê UMA variável do .env sem executá-lo como comando. O .env não é um script: valores com espaços
# ou "< >" (ex.: MAIL_FROM) quebrariam o "source". Aceita valores entre aspas simples ou duplas.
env_get() {
  local name="$1" default="${2:-}" value=""
  if [ -f ./.env ]; then
    value="$(sed -n "s/^[[:space:]]*${name}[[:space:]]*=[[:space:]]*//p" ./.env | tail -n 1 | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")"
  fi
  printf '%s' "${value:-$default}"
}
