import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { answerIndex, conversations, getDb, messages, messageSources, type ConsultFilters } from "@paluama/db";
import { embedQuery, toSqlVector } from "@paluama/core/embeddings";
import { normalize } from "./search";

/**
 * Reaproveitamento de respostas pela equipe (sem o nome de quem perguntou):
 *  - mesma pergunta (sem acentos/pontuação), mesmo escopo e biblioteca sem mudanças → a resposta
 *    anterior é mostrada na hora, sem chamar a IA (custo zero);
 *  - pergunta parecida (por significado) no mesmo escopo → oferecida como sugestão antes de chamar a IA.
 * O funcionário sempre pode pedir uma resposta nova ("Perguntar de novo à IA").
 */

/** Semelhança mínima (cosseno) para sugerir uma resposta anterior. */
// Medido com o modelo local: paráfrases ficam entre 0,94 e 0,98; perguntas diferentes do mesmo tema
// chegam a 0,91 ("Cobre alagamento?" × "Cobre danos elétricos?").
export const SIMILARITY_THRESHOLD = 0.93;

export function normalizeQuestion(question: string): string {
  return normalize(question).replace(/[^a-z0-9]+/g, " ").trim();
}

export function scopeKeyFor(f: ConsultFilters): string {
  return [
    f.lineId,
    [...f.insurerIds].sort().join(",") || "todas",
    f.productId ?? "-",
    f.mode,
    f.referenceDate ? `data:${f.referenceDate}` : f.includeHistorical ? "com-historico" : "atuais",
  ].join("|");
}

export async function questionEmbedding(question: string): Promise<number[] | null> {
  try {
    return await embedQuery(question);
  } catch (error) {
    console.error("[consulta] cálculo do significado da pergunta falhou", error);
    return null;
  }
}

/** Resposta anterior idêntica e ainda válida (mesma impressão digital da biblioteca). */
export async function findExactAnswer(scopeKey: string, questionNorm: string, fingerprint: string) {
  const [row] = await getDb()
    .select({ messageId: answerIndex.messageId, createdAt: answerIndex.createdAt })
    .from(answerIndex)
    .where(and(eq(answerIndex.scopeKey, scopeKey), eq(answerIndex.questionNorm, questionNorm), eq(answerIndex.fingerprint, fingerprint)))
    .orderBy(desc(answerIndex.createdAt))
    .limit(1);
  return row ?? null;
}

export interface SimilarAnswer {
  messageId: string;
  question: string;
  answeredAt: string;
  similarity: number;
}

/** Perguntas parecidas já respondidas no mesmo escopo, com a biblioteca igual. */
export async function findSimilarAnswers(scopeKey: string, fingerprint: string, embedding: number[], limit = 3): Promise<SimilarAnswer[]> {
  const vector = toSqlVector(embedding);
  const rows = await getDb().execute<{ message_id: string; question: string; created_at: Date; similarity: number }>(sql`
    select ai.message_id, ai.created_at, 1 - (ai.question_embedding <=> ${vector}::vector) as similarity,
      (select u.content from messages u where u.conversation_id = m.conversation_id and u.role = 'user' order by u.created_at limit 1) as question
    from answer_index ai
    join messages m on m.id = ai.message_id
    where ai.scope_key = ${scopeKey} and ai.fingerprint = ${fingerprint} and ai.question_embedding is not null
    order by ai.question_embedding <=> ${vector}::vector
    limit ${limit * 3}`);
  const seen = new Set<string>();
  const out: SimilarAnswer[] = [];
  for (const r of rows.rows) {
    if (Number(r.similarity) < SIMILARITY_THRESHOLD) continue;
    const key = normalizeQuestion(r.question);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ messageId: r.message_id, question: r.question, answeredAt: new Date(r.created_at).toISOString(), similarity: Math.round(Number(r.similarity) * 100) / 100 });
    if (out.length >= limit) break;
  }
  return out;
}

export async function indexAnswer(p: { messageId: string; lineId: string; scopeKey: string; questionNorm: string; embedding: number[] | null; fingerprint: string }) {
  await getDb()
    .insert(answerIndex)
    .values({
      messageId: p.messageId,
      lineId: p.lineId,
      scopeKey: p.scopeKey,
      questionNorm: p.questionNorm,
      questionEmbedding: p.embedding,
      fingerprint: p.fingerprint,
    })
    .onConflictDoNothing();
}

/**
 * Copia a resposta anterior para o histórico de quem perguntou agora (com as mesmas fontes),
 * sem chamar a IA. Devolve o id da nova mensagem.
 */
export async function copyAnswer(p: { fromMessageId: string; userId: string; question: string; filters: ConsultFilters; conversationTitle: string }) {
  const db = getDb();
  const original = await db.query.messages.findFirst({ where: eq(messages.id, p.fromMessageId) });
  if (!original) return null;
  const sources = await db.select().from(messageSources).where(eq(messageSources.messageId, p.fromMessageId)).orderBy(messageSources.position);
  return db.transaction(async (tx) => {
    const [conversation] = await tx
      .insert(conversations)
      .values({ userId: p.userId, title: p.conversationTitle, lineId: p.filters.lineId, filters: p.filters })
      .returning({ id: conversations.id });
    await tx.insert(messages).values({ conversationId: conversation.id, role: "user", content: p.question });
    const [copy] = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        role: "assistant",
        content: original.content,
        status: original.status,
        model: original.model,
        retrieval: original.retrieval,
        reusedFromMessageId: original.id,
      })
      .returning({ id: messages.id });
    if (sources.length) {
      await tx.insert(messageSources).values(sources.map(({ id: _id, messageId: _m, ...s }) => ({ ...s, messageId: copy.id })));
    }
    return { conversationId: conversation.id, messageId: copy.id, original, sources };
  });
}
