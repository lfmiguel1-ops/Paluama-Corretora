/**
 * Fila de tarefas em segundo plano (pg-boss, dentro do próprio PostgreSQL).
 * O site só ENFILEIRA; quem executa é o worker (apps/worker).
 */
import { PgBoss } from "pg-boss";

export const PROCESS_DOCUMENT_QUEUE = "processar-documento";
/** Verificação semanal das origens (URLs) monitoradas. */
export const CHECK_SOURCES_QUEUE = "verificar-fontes";
/** Limpeza diária conforme o prazo de guarda configurado. */
export const RETENTION_QUEUE = "limpeza-retencao";
/** Download dos PDFs aprovados na lista de disponibilidade das páginas das seguradoras. */
export const DOWNLOAD_LINKS_QUEUE = "baixar-pdfs-aprovados";

export interface ProcessDocumentJob {
  versionId: string;
}

type Role = "web" | "worker";

const globalForBoss = globalThis as unknown as { __paluamaBoss?: Promise<PgBoss> };

async function createBoss(role: Role): Promise<PgBoss> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL não está definida.");
  const boss = new PgBoss({
    connectionString,
    schema: "pgboss",
    // Servidor lento ocupado com OCR/índice: 10 s (padrão) é pouco para abrir uma conexão.
    connectionTimeoutMillis: 30_000,
    // Manutenção e agendamentos rodam só no worker.
    supervise: role === "worker",
    schedule: role === "worker",
  });
  boss.on("error", (error) => console.error("[fila]", error));
  await boss.start();
  await boss.createQueue(PROCESS_DOCUMENT_QUEUE, {
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    // Um PDF grande digitalizado pode levar vários minutos de OCR.
    expireInSeconds: 60 * 60,
  });
  await boss.createQueue(DOWNLOAD_LINKS_QUEUE, { retryLimit: 2, retryDelay: 120, expireInSeconds: 2 * 60 * 60 });
  return boss;
}

export function getBoss(role: Role = "web"): Promise<PgBoss> {
  globalForBoss.__paluamaBoss ??= createBoss(role).catch((error) => {
    globalForBoss.__paluamaBoss = undefined;
    throw error;
  });
  return globalForBoss.__paluamaBoss;
}

/** Pede o processamento de uma versão. Um mesmo documento não entra duas vezes na fila. */
export async function enqueueProcessing(versionId: string): Promise<void> {
  const boss = await getBoss("web");
  await boss.send(PROCESS_DOCUMENT_QUEUE, { versionId } satisfies ProcessDocumentJob, {
    singletonKey: versionId,
  });
}

/** Pede o download dos PDFs aprovados na lista (um único trabalho de cada vez). */
export async function enqueueLinkDownloads(): Promise<void> {
  const boss = await getBoss("web");
  await boss.send(DOWNLOAD_LINKS_QUEUE, {});
}

export async function stopBoss(): Promise<void> {
  const pending = globalForBoss.__paluamaBoss;
  globalForBoss.__paluamaBoss = undefined;
  if (pending) await (await pending).stop({ graceful: true });
}
