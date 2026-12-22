/**
 * Busca por significado com modelo GRATUITO rodando no próprio servidor (sem enviar texto a terceiros).
 * Modelo: multilingual-e5-base (bom em português), versão compactada de 279 MB, vetores de 768 números.
 *
 * Variáveis: MODEL_CACHE_DIR (pasta do modelo baixado), EMBEDDING_ALLOW_DOWNLOAD ("false" = só usa o que já
 * estiver na pasta; padrão: baixa do Hugging Face na primeira vez).
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { documentChunks, getDb } from "@paluama/db";

export const EMBEDDING_MODEL = "Xenova/multilingual-e5-base";
export const EMBEDDING_DIMENSIONS = 768;
const BATCH_SIZE = 16;

type Extractor = (texts: string[], options: { pooling: "mean"; normalize: boolean }) => Promise<{ tolist(): number[][] }>;

const globalForModel = globalThis as unknown as { __paluamaEmbedder?: Promise<Extractor> };

async function loadModel(): Promise<Extractor> {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = process.env.MODEL_CACHE_DIR ?? ".cache-modelos";
  env.allowRemoteModels = process.env.EMBEDDING_ALLOW_DOWNLOAD !== "false";
  // Núcleos usados no cálculo (padrão 2): sem limite, o modelo ocupa o processador inteiro e o banco de
  // dados (na mesma máquina) fica sem vez — num processador antigo isso derruba as conexões da fila.
  const threads = Math.max(1, Number(process.env.EMBEDDING_THREADS ?? 2) || 2);
  const extractor = await pipeline("feature-extraction", EMBEDDING_MODEL, {
    dtype: "q8",
    session_options: { intraOpNumThreads: threads, interOpNumThreads: 1 },
  });
  return extractor as unknown as Extractor;
}

function getModel(): Promise<Extractor> {
  globalForModel.__paluamaEmbedder ??= loadModel().catch((error) => {
    globalForModel.__paluamaEmbedder = undefined;
    throw error;
  });
  return globalForModel.__paluamaEmbedder;
}

/**
 * O modelo e5 trabalha com até 512 "pedaços de palavra" (~1.800 caracteres em português).
 * Os trechos são gerados com ~1.400 caracteres para caber inteiros; este corte é só uma garantia.
 */
const MAX_CHARS = 1800;

async function embed(texts: string[]): Promise<number[][]> {
  const model = await getModel();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE).map((t) => t.slice(0, MAX_CHARS));
    const result = await model(batch, { pooling: "mean", normalize: true });
    out.push(...result.tolist());
  }
  return out;
}

/** Vetor de uma pergunta (o modelo e5 exige o prefixo "query:"). */
export async function embedQuery(text: string): Promise<number[]> {
  const [vector] = await embed([`query: ${text}`]);
  return vector;
}

/** Vetores de trechos de documentos (prefixo "passage:"). */
export function embedPassages(texts: string[]): Promise<number[][]> {
  return embed(texts.map((t) => `passage: ${t}`));
}

export function toSqlVector(vector: number[]): string {
  return `[${vector.map((v) => (Number.isFinite(v) ? v.toFixed(6) : "0")).join(",")}]`;
}

/**
 * Calcula os vetores dos trechos que ainda não têm (de uma versão, ou de todas).
 * Retorna quantos trechos foram indexados.
 */
export async function embedMissingChunks(versionId?: string, limit = 2000): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ id: documentChunks.id, header: documentChunks.contextHeader, content: documentChunks.content })
    .from(documentChunks)
    .where(versionId ? and(eq(documentChunks.versionId, versionId), isNull(documentChunks.embedding)) : isNull(documentChunks.embedding))
    .orderBy(asc(documentChunks.versionId), asc(documentChunks.chunkIndex))
    .limit(limit);
  // Grava a cada lote: num servidor lento o cálculo leva minutos, e o que já foi feito não se perde
  // se o processo for interrompido. Entre os lotes, devolve a vez às outras tarefas (fila, saúde).
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const vectors = await embedPassages(batch.map((r) => `${r.header}\n${r.content}`));
    for (let j = 0; j < batch.length; j++) {
      await db
        .update(documentChunks)
        .set({ embedding: sql`${toSqlVector(vectors[j])}::vector` as unknown as number[] })
        .where(eq(documentChunks.id, batch[j].id));
    }
    await new Promise((r) => setImmediate(r));
  }
  return rows.length;
}
