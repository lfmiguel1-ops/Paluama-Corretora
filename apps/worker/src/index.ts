/**
 * Worker da Central de Inteligência: executa, em segundo plano, o processamento dos PDFs
 * (validação, OCR, extração de texto, trechos). Nunca bloqueia o site.
 *
 * Variáveis: DATABASE_URL, STORAGE_DIR, WORKER_CONCURRENCY (padrão 1), WORKER_HEALTH_PORT (padrão 3001).
 */
import { existsSync } from "node:fs";
import http from "node:http";
import { and, inArray, lt, or, eq } from "drizzle-orm";

if (!process.env.DATABASE_URL) {
  for (const file of ["../web/.env.local", ".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

const { documentVersions, getDb, getPool } = await import("@paluama/db");
const { enqueueProcessing, getBoss, PROCESS_DOCUMENT_QUEUE, stopBoss } = await import("@paluama/core/queue");
const { processVersion } = await import("@paluama/core/processing");
type ProcessDocumentJob = import("@paluama/core/queue").ProcessDocumentJob;

const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 1));
let processed = 0;
let lastJobAt: Date | null = null;

const boss = await getBoss("worker");

await boss.work<ProcessDocumentJob>(
  PROCESS_DOCUMENT_QUEUE,
  { batchSize: 1, localConcurrency: concurrency, pollingIntervalSeconds: 2 },
  async ([job]) => {
    const started = Date.now();
    const outcome = await processVersion(job.data.versionId);
    processed += 1;
    lastJobAt = new Date();
    console.log(`[worker] versão ${job.data.versionId}: ${outcome} em ${Math.round((Date.now() - started) / 1000)} s`);
    return { outcome };
  },
);

/**
 * Recupera versões que ficaram para trás (ex.: o site caiu logo após o upload, ou o worker
 * foi reiniciado no meio de um processamento). A fila não duplica: usa o id como chave única.
 */
async function sweep() {
  const staleBefore = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const stuck = await getDb()
    .select({ id: documentVersions.id })
    .from(documentVersions)
    .where(
      or(
        eq(documentVersions.processingStatus, "recebido"),
        and(
          inArray(documentVersions.processingStatus, ["em_processamento"]),
          lt(documentVersions.processingStartedAt, staleBefore),
        ),
      ),
    )
    .limit(500);
  for (const { id } of stuck) await enqueueProcessing(id);
  if (stuck.length) console.log(`[worker] ${stuck.length} versão(ões) recolocada(s) na fila`);
}
await sweep();
const sweepTimer = setInterval(() => sweep().catch((e) => console.error("[worker] varredura", e)), 10 * 60 * 1000);

// Verificação de saúde para o Docker: GET /saude → 200.
const health = http.createServer((req, res) => {
  if (req.url === "/saude") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, processed, lastJobAt }));
    return;
  }
  res.writeHead(404).end();
});
const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);
health.listen(port, "127.0.0.1", () => console.log(`[worker] pronto (concorrência ${concurrency}, saúde em :${port}/saude)`));

async function shutdown(signal: string) {
  console.log(`[worker] encerrando (${signal})…`);
  clearInterval(sweepTimer);
  health.close();
  await stopBoss();
  await getPool().end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
