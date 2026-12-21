import "server-only";
import { and, asc, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { Marked } from "marked";
import { z } from "zod";
import {
  conversations,
  emailDeliveryLogs,
  getDb,
  insuranceLines,
  messages,
  messageSources,
  sharedAnswers,
  users,
} from "@paluama/db";
import { AI_DISCLAIMER, answerAsPlainText, sourceLine, type AnswerSourceView } from "@/lib/shared/answer-format";
import { can } from "@/lib/shared/permissions";
import { writeAudit } from "./audit";
import { sendEmail } from "./email";
import { env } from "./env";

/** Erro com mensagem pronta para a tela. */
export class AnswerError extends Error {}

export interface AnswerActor {
  id: string;
  role: string;
  name?: string;
  ipAddress?: string | null;
}

/** Situações em que a resposta pode ser copiada, enviada ou compartilhada. */
const SHAREABLE = new Set(["concluida", "sem_evidencia", "sem_ia"]);

export interface AnswerDetail {
  messageId: string;
  conversationId: string;
  ownerId: string;
  question: string;
  text: string;
  status: string;
  createdAt: Date;
  lineName: string | null;
  warnings: string[];
  insurersWithoutDocuments: string[];
  sources: AnswerSourceView[];
  shareable: boolean;
}

export async function loadAnswer(messageId: string): Promise<AnswerDetail | null> {
  const db = getDb();
  const [row] = await db
    .select({
      messageId: messages.id,
      conversationId: conversations.id,
      ownerId: conversations.userId,
      question: conversations.title,
      text: messages.content,
      status: messages.status,
      createdAt: messages.createdAt,
      retrieval: messages.retrieval,
      lineName: insuranceLines.name,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .leftJoin(insuranceLines, eq(insuranceLines.id, conversations.lineId))
    .where(and(eq(messages.id, messageId), eq(messages.role, "assistant")));
  if (!row) return null;
  // A pergunta completa fica na mensagem do usuário (o título da conversa é resumido).
  const [userMessage] = await db
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, row.conversationId), eq(messages.role, "user")))
    .orderBy(asc(messages.createdAt))
    .limit(1);
  const sources = await db
    .select()
    .from(messageSources)
    .where(eq(messageSources.messageId, messageId))
    .orderBy(asc(messageSources.position));
  return {
    messageId: row.messageId,
    conversationId: row.conversationId,
    ownerId: row.ownerId,
    question: userMessage?.content ?? row.question,
    text: row.text,
    status: row.status ?? "concluida",
    createdAt: row.createdAt,
    lineName: row.lineName,
    warnings: row.retrieval?.warnings ?? [],
    insurersWithoutDocuments: row.retrieval?.insurersWithoutDocuments ?? [],
    shareable: SHAREABLE.has(row.status ?? ""),
    sources: sources.map((s) => ({
      label: s.citationLabel,
      versionId: s.versionId,
      insurerName: s.insurerName,
      productNames: s.productNames,
      documentTitle: s.documentTitle,
      documentType: s.documentType,
      versionLabel: s.versionLabel,
      validityStatus: s.validityStatus,
      pageStart: s.pageStart,
      pageEnd: s.pageEnd,
      printedPageStart: s.printedPageStart,
      sectionTitle: s.sectionTitle,
      excerpt: s.excerpt,
    })),
  };
}

/** Resposta do próprio funcionário (o histórico é pessoal). */
export async function getOwnAnswer(messageId: string, actor: AnswerActor): Promise<AnswerDetail | null> {
  if (!can(actor.role, "search.use") || !/^[0-9a-f-]{36}$/i.test(messageId)) return null;
  const answer = await loadAnswer(messageId);
  return answer && answer.ownerId === actor.id ? answer : null;
}

// ---------------------------------------------------------------------------
// Link interno
// ---------------------------------------------------------------------------

/** Cria (ou reaproveita) o link interno da resposta. Só o autor da consulta pode compartilhar. */
export async function shareAnswer(messageId: string, actor: AnswerActor): Promise<string> {
  const answer = await getOwnAnswer(messageId, actor);
  if (!answer) throw new AnswerError("Resposta não encontrada.");
  if (!answer.shareable) throw new AnswerError("Esta resposta não pode ser compartilhada.");
  const db = getDb();
  const existing = await db.query.sharedAnswers.findFirst({
    where: and(eq(sharedAnswers.messageId, messageId), eq(sharedAnswers.createdBy, actor.id), isNull(sharedAnswers.revokedAt)),
  });
  if (existing) return existing.id;
  const [created] = await db.insert(sharedAnswers).values({ messageId, createdBy: actor.id }).returning({ id: sharedAnswers.id });
  await writeAudit({ action: "answer.share", actorUserId: actor.id, targetType: "message", targetId: messageId, ipAddress: actor.ipAddress });
  return created.id;
}

export async function revokeShare(shareId: string, actor: AnswerActor): Promise<void> {
  const [row] = await getDb()
    .update(sharedAnswers)
    .set({ revokedAt: new Date() })
    .where(and(eq(sharedAnswers.id, shareId), eq(sharedAnswers.createdBy, actor.id), isNull(sharedAnswers.revokedAt)))
    .returning({ messageId: sharedAnswers.messageId });
  if (!row) throw new AnswerError("Link não encontrado ou já desativado.");
  await writeAudit({ action: "answer.share_revoke", actorUserId: actor.id, targetType: "message", targetId: row.messageId, ipAddress: actor.ipAddress });
}

export async function activeShareFor(messageId: string, userId: string): Promise<string | null> {
  const row = await getDb().query.sharedAnswers.findFirst({
    where: and(eq(sharedAnswers.messageId, messageId), eq(sharedAnswers.createdBy, userId), isNull(sharedAnswers.revokedAt)),
  });
  return row?.id ?? null;
}

/** Resposta aberta por link interno: qualquer funcionário logado e autorizado, enquanto o link estiver ativo. */
export async function getSharedAnswer(shareId: string, actor: AnswerActor) {
  if (!can(actor.role, "search.use") || !/^[0-9a-f-]{36}$/i.test(shareId)) return null;
  const [share] = await getDb()
    .select({ messageId: sharedAnswers.messageId, revokedAt: sharedAnswers.revokedAt, createdAt: sharedAnswers.createdAt, sharedBy: users.name })
    .from(sharedAnswers)
    .innerJoin(users, eq(users.id, sharedAnswers.createdBy))
    .where(eq(sharedAnswers.id, shareId));
  if (!share || share.revokedAt) return null;
  const answer = await loadAnswer(share.messageId);
  return answer ? { ...answer, sharedBy: share.sharedBy, sharedAt: share.createdAt } : null;
}

// ---------------------------------------------------------------------------
// E-mail
// ---------------------------------------------------------------------------

export const MAX_RECIPIENTS = 5;
export const MAX_EMAILS_PER_DAY = 30;

const emailSchema = z.object({
  recipients: z
    .string()
    .transform((v) => [...new Set(v.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))])
    .pipe(
      z
        .array(z.email("Há um e-mail inválido entre os destinatários."))
        .min(1, "Informe ao menos um destinatário.")
        .max(MAX_RECIPIENTS, `No máximo ${MAX_RECIPIENTS} destinatários por envio.`),
    ),
  subject: z.string().trim().min(3, "Informe o assunto.").max(200, "Assunto muito longo."),
  note: z.string().trim().max(2000, "Mensagem muito longa.").default(""),
});
export type EmailInput = z.input<typeof emailSchema>;

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const markdown = new Marked({ gfm: true, breaks: false });

/** Markdown da resposta → HTML seguro (todo HTML vindo do texto é neutralizado antes). */
function answerHtml(text: string): string {
  const html = markdown.parse(escapeHtml(text), { async: false }) as string;
  return html
    .replaceAll("<table>", '<table style="border-collapse:collapse;width:100%;font-size:13px">')
    .replaceAll("<th>", '<th style="border:1px solid #d6d3d1;background:#f5f5f4;padding:6px;text-align:left">')
    .replaceAll("<td>", '<td style="border:1px solid #d6d3d1;padding:6px;vertical-align:top">');
}

export function buildAnswerEmail(answer: AnswerDetail, note: string, senderName: string) {
  const logoUrl = `${env().APP_URL}/marca/logo-paluama.png`;
  const sources = answer.sources.map((s) => `<li style="margin:0 0 6px">${escapeHtml(sourceLine(s))}</li>`).join("");
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1c1c">
<div style="max-width:720px;margin:24px auto;background:#ffffff;border-radius:8px;border-top:6px solid #e2001a;padding:28px">
<img src="${escapeHtml(logoUrl)}" width="170" alt="Paluama Corretora de Seguros" style="display:block;margin:0 0 6px;border:0">
<p style="margin:0 0 20px;font-size:12px;font-weight:bold;text-transform:uppercase;color:#141414">Central de Inteligência em Seguros</p>
${note ? `<p style="margin:0 0 16px;white-space:pre-wrap">${escapeHtml(note)}</p><hr style="border:0;border-top:1px solid #e3e1df;margin:16px 0">` : ""}
<p style="margin:0 0 4px;font-size:12px;color:#5c5c5c">Pergunta${answer.lineName ? ` · ${escapeHtml(answer.lineName)}` : ""}</p>
<p style="margin:0 0 16px;font-weight:bold">${escapeHtml(answer.question)}</p>
<div style="font-size:14px;line-height:1.5">${answerHtml(answer.text)}</div>
${sources ? `<p style="margin:20px 0 6px;font-weight:bold">Fontes</p><ul style="margin:0;padding-left:18px;font-size:13px;color:#333">${sources}</ul>` : ""}
<p style="margin:20px 0 0;font-size:12px;color:#7a7a7a">${escapeHtml(AI_DISCLAIMER)}<br>Enviado por ${escapeHtml(senderName)} pela Central de Inteligência em Seguros Paluama.</p>
</div></body></html>`;
  const text = `${note ? `${note}\n\n---\n\n` : ""}${answerAsPlainText({ question: answer.question, text: answer.text, sources: answer.sources, createdAt: answer.createdAt })}\n\nEnviado por ${senderName}.`;
  return { html, text };
}

/** Envia a resposta (com fontes e aviso) pelo SMTP corporativo. Exige confirmação na tela. */
export async function emailAnswer(messageId: string, input: EmailInput, actor: AnswerActor & { name: string }) {
  const parsed = emailSchema.safeParse(input);
  if (!parsed.success) throw new AnswerError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const { recipients, subject, note } = parsed.data;
  const answer = await getOwnAnswer(messageId, actor);
  if (!answer) throw new AnswerError("Resposta não encontrada.");
  if (!answer.shareable) throw new AnswerError("Esta resposta não pode ser enviada.");

  const db = getDb();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(emailDeliveryLogs)
    .where(and(eq(emailDeliveryLogs.userId, actor.id), gte(emailDeliveryLogs.createdAt, since)));
  if (n >= MAX_EMAILS_PER_DAY) throw new AnswerError(`Limite de ${MAX_EMAILS_PER_DAY} envios por dia atingido.`);

  const { html, text } = buildAnswerEmail(answer, note, actor.name);
  try {
    for (const to of recipients) await sendEmail({ to, subject, html, text });
  } catch (error) {
    console.error("[e-mail] falha no envio da resposta", error);
    await db.insert(emailDeliveryLogs).values({
      messageId,
      userId: actor.id,
      recipients,
      subject,
      status: "falhou",
      error: String((error as Error)?.message ?? error).slice(0, 500),
    });
    throw new AnswerError(
      "Não foi possível enviar o e-mail. Verifique os endereços ou tente mais tarde. Se o problema continuar, avise o administrador (configuração de e-mail).",
    );
  }
  await db.insert(emailDeliveryLogs).values({ messageId, userId: actor.id, recipients, subject, status: "enviado" });
  await writeAudit({
    action: "answer.email",
    actorUserId: actor.id,
    targetType: "message",
    targetId: messageId,
    ipAddress: actor.ipAddress,
    details: { recipients: recipients.length },
  });
  return { sentTo: recipients };
}

// ---------------------------------------------------------------------------
// Histórico pessoal
// ---------------------------------------------------------------------------

export async function listHistory(userId: string, search = "") {
  const term = search.trim().toLowerCase().replace(/[%_]/g, "");
  const rows = await getDb()
    .select({
      conversationId: conversations.id,
      question: conversations.title,
      createdAt: conversations.createdAt,
      lineName: insuranceLines.name,
      messageId: messages.id,
      status: messages.status,
    })
    .from(conversations)
    .leftJoin(insuranceLines, eq(insuranceLines.id, conversations.lineId))
    .leftJoin(messages, and(eq(messages.conversationId, conversations.id), eq(messages.role, "assistant")))
    .where(and(eq(conversations.userId, userId), term ? sql`lower(${conversations.title}) like ${`%${term}%`}` : undefined))
    .orderBy(desc(conversations.createdAt))
    .limit(200);
  return rows;
}
