# syntax=docker/dockerfile:1
# Imagem da Central de Inteligência Paluama.
# Base Debian (glibc) para compatibilidade com o módulo nativo de senhas (Argon2).

FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
RUN npm run build

# Ferramentas de linha de comando: migrações do banco e criação do primeiro administrador.
FROM deps AS tools
COPY . .
ENV NODE_ENV=production
CMD ["npm", "run", "db:migrate"]

# Imagem final, enxuta, só com o necessário para rodar o site.
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 paluama && useradd --system --uid 1001 --gid paluama paluama
COPY --from=build --chown=paluama:paluama /app/apps/web/.next/standalone ./
COPY --from=build --chown=paluama:paluama /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=paluama:paluama /app/apps/web/public ./apps/web/public
USER paluama
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/auth/ok').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
