/**
 * Worker da Central de Inteligência: executa, em segundo plano, o processamento dos PDFs
 * (validação, OCR, extração de texto, trechos). Nunca bloqueia o site.
 *
 * Variáveis: DATABASE_URL, STORAGE_DIR, MODEL_CACHE_DIR, WORKER_CONCURRENCY (padrão 1), WORKER_HEALTH_PORT (padrão 3001).
 */
import { existsSync } from "node:fs";
import http from "node:http";
import { and, inArray, lt, or, eq } from "drizzle-orm";

if (!process.env.DATABASE_URL) {
  for (const file of ["../web/.env.local", ".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

const { documentVersions, getDb, getPool, sourcePageLinks } = await import("@paluama/db");
const { CHECK_SOURCES_QUEUE, DOWNLOAD_LINKS_QUEUE, enqueueLinkDownloads, enqueueProcessing, getBoss, PROCESS_DOCUMENT_QUEUE, RETENTION_QUEUE, stopBoss } =
  await import("@paluama/core/queue");
const { checkAllSources } = await import("@paluama/core/source-check");
const { checkAllPages, downloadQueuedLinks, finalizePreApproval } = await import("@paluama/core/page-watch");
const { runRetention } = await import("@paluama/core/retention");
const { processVersion } = await import("@paluama/core/processing");
const { embedMissingChunks } = await import("@paluama/core/embeddings");
const { alertIfUnhealthy, checkHealth } = await import("@paluama/core/health");
type HealthReport = import("@paluama/core/health").HealthReport;
type ProcessDocumentJob = import("@paluama/core/queue").ProcessDocumentJob;

const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 1));
let processed = 0;
let lastJobAt: Date | null = null;

const boss = await getBoss("worker");

await boss.work<ProcessDocumentJob>(
  PROCESS_DOCUMENT_QUEUE,
  { batchSize: 1, localConcurrency: concurrency, pollingIntervalSeconds: 2 },
  async ([job]) => {
    // Só processa o que está esperando leitura (toda entrada na fila marca "recebido" antes) ou uma
    // leitura interrompida há mais de 2 h. Pedido repetido de uma versão já lida é descartado.
    const [current] = await getDb()
      .select({ status: documentVersions.processingStatus, startedAt: documentVersions.processingStartedAt })
      .from(documentVersions)
      .where(eq(documentVersions.id, job.data.versionId));
    const stale = current?.status === "em_processamento" && (!current.startedAt || current.startedAt < new Date(Date.now() - 2 * 60 * 60 * 1000));
    if (!current || (current.status !== "recebido" && !stale)) return { outcome: "repetido" };
    const started = Date.now();
    const outcome = await processVersion(job.data.versionId);
    if (outcome === "processado") {
      // Vetores de significado para a busca. Se falhar, a varredura tenta de novo depois;
      // a busca por palavras funciona mesmo sem eles.
      try {
        const n = await embedMissingChunks(job.data.versionId);
        console.log(`[worker] versão ${job.data.versionId}: ${n} trecho(s) indexado(s) por significado`);
      } catch (error) {
        console.error("[worker] falha ao calcular vetores", error);
      }
    }
    if (outcome === "processado") {
      // Lido sem falha crítica = já vale na consulta (anexado precisa mencionar a seguradora).
      const auto = await finalizePreApproval(job.data.versionId);
      if (auto !== "nada") console.log(`[worker] versão ${job.data.versionId}: ${auto === "aprovada" ? "incluída na consulta" : "recusada (seguradora não aparece no PDF)"}`);
    }
    processed += 1;
    lastJobAt = new Date();
    console.log(`[worker] versão ${job.data.versionId}: ${outcome} em ${Math.round((Date.now() - started) / 1000)} s`);
    return { outcome };
  },
);

// Rotinas agendadas (horário de Brasília). Executam uma de cada vez, sem sobrepor.
await boss.createQueue(CHECK_SOURCES_QUEUE, { policy: "singleton", retryLimit: 1, expireInSeconds: 3 * 60 * 60 });
await boss.createQueue(RETENTION_QUEUE, { policy: "singleton", retryLimit: 1, expireInSeconds: 60 * 60 });
// Segunda-feira, 6h: lê as páginas das seguradoras (PDFs novos entram na lista de disponibilidade e a
// equipe é avisada; nada novo é baixado sem aprovação) e confere os PDFs monitorados individualmente.
await boss.schedule(CHECK_SOURCES_QUEUE, "0 6 * * 1", null, { tz: "America/Sao_Paulo" });
// Todo dia, 3h30: apaga registros mais antigos que o prazo de guarda configurado.
await boss.schedule(RETENTION_QUEUE, "30 3 * * *", null, { tz: "America/Sao_Paulo" });
await boss.work(CHECK_SOURCES_QUEUE, async () => {
  const pages = await checkAllPages();
  console.log(
    `[worker] páginas das seguradoras: ${pages.pages} lida(s), ${pages.available} PDF(s) novo(s) na lista, ${pages.changed} alterado(s), ${pages.errors} com erro`,
  );
  const totals = await checkAllSources();
  console.log(`[worker] origens verificadas: ${totals.igual} sem alteração, ${totals.alterado} alterada(s), ${totals.erro} com erro`);
  return { pages, ...totals };
});
await boss.work(DOWNLOAD_LINKS_QUEUE, { batchSize: 1, pollingIntervalSeconds: 5 }, async () => {
  const totals = await downloadQueuedLinks();
  console.log(`[worker] PDFs das fontes: ${totals.downloaded} baixado(s), ${totals.duplicates} já existente(s), ${totals.failures} com erro`);
  return totals;
});
await boss.work(RETENTION_QUEUE, async () => {
  const removed = await runRetention();
  console.log("[worker] limpeza por prazo de guarda:", JSON.stringify(removed));
  return removed;
});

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
  // Não repete o pedido de quem já está na fila (a fila não descarta repetidos sozinha).
  const queued = new Set(
    (
      await getPool().query<{ key: string }>(
        `select distinct singleton_key as key from pgboss.job where name = $1 and state in ('created','retry','active') and singleton_key is not null`,
        [PROCESS_DOCUMENT_QUEUE],
      )
    ).rows.map((r) => r.key),
  );
  const toQueue = stuck.filter(({ id }) => !queued.has(id));
  for (const { id } of toQueue) await enqueueProcessing(id);
  if (toQueue.length) console.log(`[worker] ${toQueue.length} versão(ões) recolocada(s) na fila`);
  // PDFs aprovados na lista que ficaram para trás (ex.: worker reiniciado no meio do download).
  const waiting = await getDb().select({ id: sourcePageLinks.id }).from(sourcePageLinks).where(eq(sourcePageLinks.status, "na_fila")).limit(1);
  if (waiting.length) await enqueueLinkDownloads();
  // Lidas mas ainda fora da consulta (ex.: lidas antes da inclusão automática, ou worker reiniciado
  // entre a leitura e a inclusão): finalizePreApproval decide (falha crítica nunca entra).
  const pendingApproval = await getDb()
    .select({ id: documentVersions.id })
    .from(documentVersions)
    .where(and(eq(documentVersions.processingStatus, "processado"), eq(documentVersions.approvalStatus, "aguardando_revisao")))
    .limit(200);
  for (const { id } of pendingApproval) {
    const r = await finalizePreApproval(id);
    if (r !== "nada") console.log(`[worker] versão ${id}: ${r === "aprovada" ? "incluída na consulta" : "recusada (seguradora não aparece no PDF)"}`);
  }
  health = await checkHealth();
  lastSweepAt = Date.now();
  if (!health.ok) {
    console.error("[worker] PROBLEMA:", health.problems.join(" | "));
    await alertIfUnhealthy(health);
  }
  // Por último (é o passo lento: ~2,5 s por trecho num servidor de 4 núcleos). Limite por rodada;
  // o resto fica para a próxima.
  const embedded = await embedMissingChunks(undefined, 160);
  if (embedded) console.log(`[worker] ${embedded} trecho(s) pendente(s) indexado(s) por significado`);
}
let health: HealthReport | null = null;
// Começa "em dia": o aviso de varredura atrasada só vale depois de 30 min sem rodar.
let lastSweepAt = Date.now();
let sweeping = false;
/** Uma varredura por vez: se a anterior ainda está rodando (indexação lenta), esta é pulada. */
async function runSweep() {
  if (sweeping) return;
  sweeping = true;
  try {
    await sweep();
  } catch (e) {
    console.error("[worker] varredura", e);
  } finally {
    sweeping = false;
  }
}
const sweepTimer = setInterval(() => void runSweep(), 10 * 60 * 1000);

// Verificação de saúde para o Docker: GET /saude → 200 se a fila anda e há disco; 503 se não
// (o Docker mostra o worker como "unhealthy"). A varredura a cada 10 min atualiza o diagnóstico.
const healthServer = http.createServer((req, res) => {
  if (req.url === "/saude") {
    const sweepLate = Date.now() - lastSweepAt > 30 * 60 * 1000;
    const problems = [...(health?.problems ?? []), ...(sweepLate ? ["A varredura periódica não roda há mais de 30 minutos."] : [])];
    res.writeHead(problems.length ? 503 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: problems.length === 0, problems, processed, lastJobAt }));
    return;
  }
  res.writeHead(404).end();
});
const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);
healthServer.listen(port, "127.0.0.1", () => console.log(`[worker] pronto (concorrência ${concurrency}, saúde em :${port}/saude)`));
// Primeira varredura em segundo plano: a verificação de saúde já responde enquanto ela roda.
void runSweep();

async function shutdown(signal: string) {
  console.log(`[worker] encerrando (${signal})…`);
  clearInterval(sweepTimer);
  healthServer.close();
  await stopBoss();
  await getPool().end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
