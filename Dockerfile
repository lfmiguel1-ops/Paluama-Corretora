# syntax=docker/dockerfile:1
# Imagem da Central de Inteligência Paluama.
# Base Debian (glibc) para compatibilidade com o módulo nativo de senhas (Argon2).

FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/core/package.json packages/core/
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
RUN npm run build

# Modelo gratuito de busca por significado (baixado uma vez, na montagem da imagem).
FROM deps AS modelos
COPY packages ./packages
ENV MODEL_CACHE_DIR=/models
RUN npm run model:download

# Ferramentas de linha de comando: migrações do banco e criação do primeiro administrador.
FROM deps AS tools
COPY . .
ENV NODE_ENV=production
CMD ["npm", "run", "db:migrate"]

# Worker: processamento de PDFs em segundo plano, com as ferramentas livres de PDF e OCR.
FROM deps AS worker
RUN apt-get update \
 && apt-get install -y --no-install-recommends qpdf poppler-utils tesseract-ocr tesseract-ocr-por \
 && rm -rf /var/lib/apt/lists/*
COPY . .
COPY --from=modelos /models /models
ENV NODE_ENV=production STORAGE_DIR=/data/storage WORKER_HEALTH_PORT=3001 \
    MODEL_CACHE_DIR=/models EMBEDDING_ALLOW_DOWNLOAD=false TZ=America/Sao_Paulo
RUN groupadd --system --gid 1001 paluama && useradd --system --uid 1001 --gid paluama paluama \
 && mkdir -p /data/storage && chown paluama:paluama /data/storage
USER paluama
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "apps/worker/src/index.ts"]

# Imagem final, enxuta, só com o necessário para rodar o site.
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    STORAGE_DIR=/data/storage \
    MODEL_CACHE_DIR=/models \
    EMBEDDING_ALLOW_DOWNLOAD=false \
    TZ=America/Sao_Paulo
RUN groupadd --system --gid 1001 paluama && useradd --system --uid 1001 --gid paluama paluama \
 && mkdir -p /data/storage && chown paluama:paluama /data/storage
COPY --from=build --chown=paluama:paluama /app/apps/web/.next/standalone ./
COPY --from=build --chown=paluama:paluama /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=paluama:paluama /app/apps/web/public ./apps/web/public
COPY --from=modelos /models /models
USER paluama
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/auth/ok').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
