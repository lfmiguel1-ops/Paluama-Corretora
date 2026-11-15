#!/usr/bin/env bash
# Diagnóstico do servidor — SOMENTE LEITURA. Não instala, altera nem apaga nada.
# Uso:  bash infra/scripts/diagnostico-servidor.sh > diagnostico.txt
# Envie o arquivo diagnostico.txt para a equipe técnica (ele não contém senhas).

set -u
secao() { printf '\n===== %s =====\n' "$1"; }
existe() { command -v "$1" >/dev/null 2>&1; }

secao "Data"
date

secao "Sistema operacional"
cat /etc/os-release 2>/dev/null | grep -E '^(PRETTY_NAME|VERSION_ID)=' || uname -a
uname -r

secao "CPU"
nproc 2>/dev/null
grep -m1 'model name' /proc/cpuinfo 2>/dev/null

secao "Memória"
free -h 2>/dev/null

secao "Disco"
df -h -x tmpfs -x devtmpfs 2>/dev/null

secao "Docker"
if existe docker; then
  docker --version
  docker compose version 2>/dev/null || echo "docker compose: NÃO encontrado"
  docker info --format 'Servidor Docker: {{.ServerVersion}}' 2>/dev/null || echo "Sem permissão ou serviço Docker parado"
else
  echo "Docker: NÃO instalado"
fi

secao "PostgreSQL instalado no sistema (fora do Docker)"
if existe psql; then psql --version; else echo "psql não encontrado (normal: o banco roda no Docker)"; fi

secao "Portas em uso (80, 443, 3000, 5432)"
if existe ss; then
  ss -ltnp 2>/dev/null | grep -E ':(80|443|3000|5432)\s' || echo "Nenhuma dessas portas em uso"
fi

secao "Servidores web ativos"
for s in nginx apache2 httpd caddy; do
  if existe systemctl && systemctl is-active --quiet "$s" 2>/dev/null; then echo "$s: ATIVO"; fi
done
existe wp && echo "WP-CLI encontrado (WordPress provavelmente neste servidor)"
ls -d /var/www/*/wp-config.php /var/www/html/wp-config.php 2>/dev/null && echo "WordPress encontrado neste servidor"

secao "Firewall"
if existe ufw; then ufw status 2>/dev/null || echo "ufw: sem permissão (rode com sudo)"; fi
if existe firewall-cmd; then firewall-cmd --state 2>/dev/null; fi

secao "DNS do subdomínio"
if existe getent; then getent hosts inteligencia.paluama.com.br || echo "inteligencia.paluama.com.br ainda não aponta para nenhum IP"; fi
echo "IP público deste servidor:"
(existe curl && curl -s --max-time 5 https://api.ipify.org) || echo "(não foi possível descobrir)"
echo

secao "Fuso horário e relógio"
timedatectl 2>/dev/null | grep -E 'Time zone|synchronized' || date +%Z

secao "Fim"
echo "Diagnóstico concluído."
