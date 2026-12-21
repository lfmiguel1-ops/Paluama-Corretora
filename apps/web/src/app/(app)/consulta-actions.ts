"use server";

import { and, eq } from "drizzle-orm";
import { answerFeedback, conversations, getDb, messages } from "@paluama/db";
import { requirePermission } from "@/lib/server/session";
import { reuseTeamAnswer } from "@/lib/server/team-answers";

const RATINGS = ["util", "nao_util", "incorreta"] as const;

/** Avaliação da resposta pelo funcionário (base para a homologação e melhorias). */
export async function saveFeedbackAction(messageId: string, rating: string, comment: string): Promise<{ ok: boolean; error?: string }> {
  const user = await requirePermission("search.use");
  if (!(RATINGS as readonly string[]).includes(rating)) return { ok: false, error: "Avaliação inválida." };
  // Só quem fez a consulta avalia a própria resposta.
  const [owned] = await getDb()
    .select({ id: messages.id })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.id, messageId), eq(conversations.userId, user.id), eq(messages.role, "assistant")));
  if (!owned) return { ok: false, error: "Resposta não encontrada." };
  await getDb()
    .insert(answerFeedback)
    .values({ messageId, userId: user.id, rating: rating as (typeof RATINGS)[number], comment: comment.trim().slice(0, 2000) || null })
    .onConflictDoUpdate({
      target: [answerFeedback.messageId, answerFeedback.userId],
      set: { rating: rating as (typeof RATINGS)[number], comment: comment.trim().slice(0, 2000) || null, createdAt: new Date() },
    });
  return { ok: true };
}

/** "Ver esta resposta" (sugestão de pergunta parecida): copia para o meu histórico, sem chamar a IA. */
export async function reuseTeamAnswerAction(messageId: string) {
  const user = await requirePermission("search.use");
  const r = await reuseTeamAnswer(messageId, { id: user.id, role: user.role });
  if ("error" in r) return { ok: false as const, error: r.error };
  return {
    ok: true as const,
    result: {
      messageId: r.messageId,
      status: r.answer.status,
      text: r.answer.text,
      sources: r.answer.sources,
      warnings: r.answer.warnings,
      insurersWithoutDocuments: r.answer.insurersWithoutDocuments,
      reused: { fromMessageId: messageId, answeredAt: r.answer.createdAt.toISOString() },
    },
    question: r.answer.question,
  };
}
