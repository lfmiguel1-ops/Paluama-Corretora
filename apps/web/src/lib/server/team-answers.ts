import "server-only";
import { and, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { answerIndex, conversations, getDb, insuranceLines, insurers, messages, type ConsultFilters } from "@paluama/db";
import { can } from "@/lib/shared/permissions";
import { copyAnswer } from "./ai/reuse";
import { scopeFingerprint } from "./ai/search";
import { loadAnswer, type AnswerActor } from "./answers";
import { writeAudit } from "./audit";

/**
 * Consultas da equipe: respostas completas (com fontes) que qualquer funcionário pode ver e reaproveitar.
 * Nunca mostram quem perguntou.
 */

const MODE_LABELS: Record<string, string> = {
  todas: "Todas as seguradoras",
  comparar: "Comparação",
  uma: "Uma seguradora",
  clausula: "Esclarecer cláusula",
};

export interface TeamAnswerRow {
  messageId: string;
  question: string;
  createdAt: Date;
  lineName: string | null;
  insurers: string[];
  mode: string;
  referenceDate: string | null;
}

async function insurerNames(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await getDb().select({ id: insurers.id, name: insurers.name }).from(insurers).where(inArray(insurers.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function listTeamAnswers(
  actor: AnswerActor,
  opts: { lineId?: string; insurerId?: string; busca?: string; dias?: number; limit?: number } = {},
): Promise<TeamAnswerRow[]> {
  if (!can(actor.role, "search.use")) return [];
  const where: SQL[] = [];
  if (opts.lineId && /^[0-9a-f-]{36}$/i.test(opts.lineId)) where.push(eq(answerIndex.lineId, opts.lineId));
  if (opts.insurerId && /^[0-9a-f-]{36}$/i.test(opts.insurerId)) where.push(sql`${conversations.filters}->'insurerIds' ? ${opts.insurerId}`);
  if (opts.busca?.trim()) {
    const words = opts.busca
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2)
      .slice(0, 8);
    for (const w of words) where.push(sql`${answerIndex.questionNorm} like ${`%${w}%`}`);
  }
  if (opts.dias) where.push(gte(answerIndex.createdAt, new Date(Date.now() - opts.dias * 24 * 3600 * 1000)));
  const rows = await getDb()
    .select({
      messageId: answerIndex.messageId,
      createdAt: answerIndex.createdAt,
      lineName: insuranceLines.name,
      filters: conversations.filters,
      question: sql<string>`(select u.content from messages u where u.conversation_id = ${conversations.id} and u.role = 'user' order by u.created_at limit 1)`,
    })
    .from(answerIndex)
    .innerJoin(messages, eq(messages.id, answerIndex.messageId))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .leftJoin(insuranceLines, eq(insuranceLines.id, answerIndex.lineId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(answerIndex.createdAt))
    .limit(opts.limit ?? 100);
  const names = await insurerNames([...new Set(rows.flatMap((r) => (r.filters as ConsultFilters | null)?.insurerIds ?? []))]);
  return rows.map((r) => {
    const f = (r.filters ?? {}) as Partial<ConsultFilters>;
    return {
      messageId: r.messageId,
      question: r.question,
      createdAt: r.createdAt,
      lineName: r.lineName,
      insurers: (f.insurerIds ?? []).map((id) => names.get(id) ?? "—"),
      mode: MODE_LABELS[f.mode ?? "todas"] ?? "",
      referenceDate: f.referenceDate ?? null,
    };
  });
}

/** Resposta da equipe + se a biblioteca mudou desde então. Sem o nome de quem perguntou. */
export async function getTeamAnswer(messageId: string, actor: AnswerActor) {
  if (!can(actor.role, "search.use") || !/^[0-9a-f-]{36}$/i.test(messageId)) return null;
  const db = getDb();
  const [entry] = await db
    .select({ fingerprint: answerIndex.fingerprint, filters: conversations.filters })
    .from(answerIndex)
    .innerJoin(messages, eq(messages.id, answerIndex.messageId))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(eq(answerIndex.messageId, messageId));
  if (!entry) return null;
  const answer = await loadAnswer(messageId);
  if (!answer) return null;
  const filters = entry.filters as ConsultFilters;
  const upToDate = (await scopeFingerprint(filters)) === entry.fingerprint;
  const names = await insurerNames(filters.insurerIds ?? []);
  const { ownerId: _owner, conversationId: _conversation, ...publicAnswer } = answer;
  return {
    ...publicAnswer,
    filters,
    upToDate,
    insurers: (filters.insurerIds ?? []).map((id) => names.get(id) ?? "—"),
    mode: MODE_LABELS[filters.mode] ?? "",
  };
}

/**
 * "Usar esta resposta": copia para o histórico de quem pediu, sem chamar a IA. Só se a biblioteca do
 * escopo não mudou desde a resposta (senão, o certo é perguntar de novo).
 */
export async function reuseTeamAnswer(
  messageId: string,
  actor: AnswerActor,
): Promise<{ error: string } | { messageId: string; answer: NonNullable<Awaited<ReturnType<typeof getTeamAnswer>>> }> {
  const answer = await getTeamAnswer(messageId, actor);
  if (!answer) return { error: "Resposta não encontrada." };
  if (!answer.upToDate) return { error: "A biblioteca mudou desde esta resposta (versões aprovadas ou vigência). Pergunte de novo à IA." };
  const copied = await copyAnswer({ fromMessageId: messageId, userId: actor.id, question: answer.question, filters: answer.filters, conversationTitle: answer.question.slice(0, 160) });
  if (!copied) return { error: "Resposta não encontrada." };
  await writeAudit({ action: "ai.consult", actorUserId: actor.id, targetType: "message", targetId: copied.messageId, ipAddress: actor.ipAddress, details: { reusedFrom: messageId } });
  return { messageId: copied.messageId, answer };
}
