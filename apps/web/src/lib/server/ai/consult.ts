import "server-only";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  aiUsageLogs,
  CONSULT_MODES,
  conversations,
  getDb,
  insuranceLines,
  insurers,
  messages,
  messageSources,
  type ConsultFilters,
  type MessageStatus,
  type RetrievalInfo,
} from "@paluama/db";
import { AI_DISCLAIMER, type AnswerSourceView } from "@/lib/shared/answer-format";
import { writeAudit } from "../audit";
import { validateCitations } from "./citations";
import { AnswerInterruptedError, getLlm, type QueryAnalysis } from "./llm";
import { buildUserMessage, citationLabel, SYSTEM_PROMPT } from "./prompt";
import { copyAnswer, findExactAnswer, findSimilarAnswers, indexAnswer, normalizeQuestion, questionEmbedding, scopeKeyFor, type SimilarAnswer } from "./reuse";
import { hybridSearch, normalize, scopeFingerprint, type RetrievedChunk } from "./search";
import { estimateCostUsd, getAiSettings, isAiConfigured, type UsageRecord } from "./settings";

/** Erro com mensagem pronta para o funcionário. */
export class ConsultError extends Error {}

export const consultInputSchema = z.object({
  question: z.string().trim().min(5, "Escreva a pergunta (pelo menos 5 caracteres).").max(2000, "Pergunta muito longa (máximo 2.000 caracteres)."),
  lineId: z.uuid("Escolha o ramo."),
  insurerIds: z.array(z.uuid()).max(20, "Selecione no máximo 20 seguradoras.").default([]),
  productId: z.uuid().nullable().default(null),
  mode: z.enum(CONSULT_MODES).default("todas"),
  includeHistorical: z.boolean().default(false),
  /** Data da contratação ou da última renovação da apólice (opcional). */
  referenceDate: z
    .union([z.iso.date({ error: "Data da contratação inválida." }), z.literal("")])
    .nullable()
    .default(null)
    .transform((v) => v || null)
    .refine((v) => !v || (v >= "1990-01-01" && v <= "2100-12-31"), "Data da contratação fora do intervalo aceito."),
  /** "Perguntar de novo à IA": ignora respostas anteriores e sugestões. */
  force: z.boolean().default(false),
});
export type ConsultInput = z.input<typeof consultInputSchema>;

export type SourceView = AnswerSourceView;

export type ConsultEvent =
  | { type: "inicio"; conversationId: string }
  | { type: "status"; text: string }
  | { type: "texto"; delta: string }
  | {
      type: "fim";
      messageId: string;
      status: MessageStatus;
      text: string;
      sources: SourceView[];
      warnings: string[];
      insurersWithoutDocuments: string[];
      /** Resposta reaproveitada de uma consulta anterior da equipe (sem chamar a IA). */
      reused?: { fromMessageId: string; answeredAt: string };
    }
  /** Perguntas parecidas já respondidas: a IA NÃO foi chamada; o funcionário escolhe. */
  | { type: "sugestoes"; items: SimilarAnswer[] }
  | { type: "erro"; message: string };

export { AI_DISCLAIMER };

/** Estimativa de custo de uma consulta quando ainda não há histórico (análise + resposta). */
const DEFAULT_ESTIMATED_COST_USD = 0.1;

async function checkLimits(userId: string, dailyLimit: number, monthlyBudgetUsd: number) {
  const db = getDb();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const startOfMonth = new Date(startOfDay.getFullYear(), startOfDay.getMonth(), 1);
  const [today] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiUsageLogs)
    .where(and(eq(aiUsageLogs.userId, userId), eq(aiUsageLogs.operation, "resposta"), ne(aiUsageLogs.status, "erro"), gte(aiUsageLogs.createdAt, startOfDay)));
  if ((today?.n ?? 0) >= dailyLimit) {
    throw new ConsultError(`Você atingiu o limite de ${dailyLimit} consultas com IA por dia. O limite é renovado amanhã.`);
  }
  const [month] = await db
    .select({ total: sql<string>`coalesce(sum(cost_usd), 0)::text` })
    .from(aiUsageLogs)
    .where(gte(aiUsageLogs.createdAt, startOfMonth));
  // Reserva o custo da própria consulta (média das últimas respostas): não começa uma consulta que já
  // passaria do teto. Consultas simultâneas ainda podem passar alguns centavos; o limite de gasto
  // configurado no Claude Console é a trava final.
  const [recent] = await db
    .select({ avg: sql<string | null>`avg(cost_usd)::text` })
    .from(sql`(select cost_usd from ai_usage_logs where operation = 'resposta' and status = 'ok' order by created_at desc limit 20) r`);
  const estimate = recent?.avg != null ? Number(recent.avg) : DEFAULT_ESTIMATED_COST_USD;
  if (Number(month?.total ?? 0) + estimate > monthlyBudgetUsd) {
    throw new ConsultError("O limite mensal de uso da IA foi atingido. Avise o administrador da plataforma.");
  }
}

async function logUsage(userId: string, messageId: string | null, operation: "analise_pergunta" | "resposta", usage: UsageRecord, status: "ok" | "erro" | "recusa") {
  await getDb().insert(aiUsageLogs).values({
    userId,
    messageId,
    operation,
    model: usage.model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    costUsd: estimateCostUsd(usage).toFixed(6),
    status,
    durationMs: usage.durationMs,
  });
}

function toSourceView(label: string, c: RetrievedChunk): SourceView {
  return {
    label,
    versionId: c.versionId,
    insurerName: c.insurerName,
    productNames: c.productNames,
    documentTitle: c.documentTitle,
    documentType: c.documentType,
    versionLabel: c.versionLabel,
    validityStatus: c.validityStatus,
    pageStart: c.pageStart,
    pageEnd: c.pageEnd,
    printedPageStart: c.printedPageStart,
    sectionTitle: c.sectionTitle,
    excerpt: c.content.length > 700 ? `${c.content.slice(0, 700)}…` : c.content,
  };
}

/** Seguradoras citadas na pergunta, quando o funcionário não escolheu nenhuma. */
async function matchInsurers(names: string[]): Promise<string[]> {
  if (names.length === 0) return [];
  const all = await getDb().select({ id: insurers.id, name: insurers.name }).from(insurers).where(eq(insurers.active, true));
  const wanted = names.map(normalize).filter((n) => n.length >= 3);
  return all
    .filter((i) => {
      const n = normalize(i.name);
      return wanted.some((w) => n.includes(w) || w.includes(n));
    })
    .map((i) => i.id);
}

/**
 * Executa uma consulta completa. Os eventos são enviados à tela à medida que acontecem.
 * Ordem: limites → registro da pergunta → análise (Haiku) → busca → resposta (Opus) → citações → registro.
 */
export async function runConsult(
  user: { id: string; role: string },
  rawInput: ConsultInput,
  emit: (event: ConsultEvent) => void,
  signal?: AbortSignal,
  /** Só para a ferramenta de homologação (linha de comando). O teto mensal de gasto continua valendo. */
  evaluation?: { answerModel?: string; ignoreDailyLimit?: boolean },
): Promise<void> {
  const parsed = consultInputSchema.safeParse(rawInput);
  if (!parsed.success) throw new ConsultError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const input = parsed.data;
  const db = getDb();
  const line = await db.query.insuranceLines.findFirst({ where: eq(insuranceLines.id, input.lineId) });
  if (!line) throw new ConsultError("Ramo não encontrado.");

  const settings = await getAiSettings();
  if (evaluation?.answerModel) settings.answerModel = evaluation.answerModel;
  const aiOn = isAiConfigured();

  const filters: ConsultFilters = {
    lineId: input.lineId,
    insurerIds: input.insurerIds,
    productId: input.productId,
    mode: input.mode,
    includeHistorical: input.includeHistorical,
    referenceDate: input.referenceDate,
  };

  // 0. Reaproveitamento pela equipe (antes dos limites: reaproveitar não custa nada).
  // A homologação nunca reaproveita nem é reaproveitada (compara modelos).
  const reuse = evaluation
    ? null
    : { scopeKey: scopeKeyFor(filters), questionNorm: normalizeQuestion(input.question), fingerprint: await scopeFingerprint(filters), embedding: null as number[] | null };
  if (reuse && !input.force) {
    const exact = await findExactAnswer(reuse.scopeKey, reuse.questionNorm, reuse.fingerprint);
    if (exact) {
      const copied = await copyAnswer({ fromMessageId: exact.messageId, userId: user.id, question: input.question, filters, conversationTitle: input.question.slice(0, 160) });
      if (copied) {
        emit({ type: "inicio", conversationId: copied.conversationId });
        const info = (copied.original.retrieval ?? {}) as Partial<RetrievalInfo>;
        emit({
          type: "fim",
          messageId: copied.messageId,
          status: copied.original.status as MessageStatus,
          text: copied.original.content,
          sources: copied.sources.map((s) => ({
            label: s.citationLabel, versionId: s.versionId ?? "", insurerName: s.insurerName, productNames: s.productNames, documentTitle: s.documentTitle,
            documentType: s.documentType, versionLabel: s.versionLabel, validityStatus: s.validityStatus as SourceView["validityStatus"], pageStart: s.pageStart,
            pageEnd: s.pageEnd, printedPageStart: s.printedPageStart, sectionTitle: s.sectionTitle, excerpt: s.excerpt,
          })),
          warnings: info.warnings ?? [],
          insurersWithoutDocuments: info.insurersWithoutDocuments ?? [],
          reused: { fromMessageId: exact.messageId, answeredAt: exact.createdAt.toISOString() },
        });
        await writeAudit({ action: "ai.consult", actorUserId: user.id, targetType: "message", targetId: copied.messageId, details: { reusedFrom: exact.messageId } });
        return;
      }
    }
    if (aiOn) {
      reuse.embedding = await questionEmbedding(input.question);
      const similar = reuse.embedding ? await findSimilarAnswers(reuse.scopeKey, reuse.fingerprint, reuse.embedding) : [];
      if (similar.length) {
        emit({ type: "sugestoes", items: similar });
        return;
      }
    }
  }

  if (aiOn) await checkLimits(user.id, evaluation?.ignoreDailyLimit ? Number.MAX_SAFE_INTEGER : settings.dailyQueriesPerUser, settings.monthlyBudgetUsd);
  const [conversation] = await db
    .insert(conversations)
    .values({ userId: user.id, title: input.question.slice(0, 160), lineId: input.lineId, filters })
    .returning({ id: conversations.id });
  await db.insert(messages).values({ conversationId: conversation.id, role: "user", content: input.question });
  emit({ type: "inicio", conversationId: conversation.id });

  // 1. Análise da pergunta (modelo auxiliar, barato). Se falhar, a consulta segue sem ela.
  let analysis: QueryAnalysis | null = null;
  if (aiOn) {
    emit({ type: "status", text: "Analisando a pergunta…" });
    try {
      const result = await getLlm().analyze(input.question, { lineName: line.name, model: settings.auxModel });
      analysis = result.analysis;
      await logUsage(user.id, null, "analise_pergunta", result.usage, "ok");
      if (filters.insurerIds.length === 0) {
        const mentioned = await matchInsurers(analysis.seguradorasMencionadas);
        if (mentioned.length) filters.insurerIds = mentioned;
      }
    } catch (error) {
      console.error("[consulta] falha na análise da pergunta", error);
    }
  }

  // 2. Busca híbrida nos documentos aprovados.
  emit({ type: "status", text: "Buscando nos documentos aprovados…" });
  const search = await hybridSearch({
    question: input.question,
    filters,
    extraTerms: analysis?.termosTecnicos.slice(0, 8) ?? [],
    maxChunks: settings.maxChunks,
  });
  const labels = search.chunks.map((_, i) => citationLabel(i));
  const byLabel = new Map(search.chunks.map((c, i) => [labels[i], c]));
  const retrieval: RetrievalInfo = {
    analysis: analysis as Record<string, unknown> | null,
    chunksSent: search.chunks.length,
    insurersInScope: search.insurersInScope,
    insurersWithoutDocuments: search.insurersWithoutDocuments,
    invalidCitations: [],
    warnings: [...search.warnings],
  };
  const dateLabel = input.referenceDate ? input.referenceDate.split("-").reverse().join("/") : null;
  if (dateLabel) {
    retrieval.warnings.unshift(`Pesquisa nas versões vigentes em ${dateLabel} (data da contratação/renovação informada).`);
    if (search.insurersWithoutVersionOnDate.length) {
      retrieval.warnings.push(`Sem versão vigente em ${dateLabel} na biblioteca: ${search.insurersWithoutVersionOnDate.join(", ")}. Essas seguradoras não foram analisadas.`);
    }
    const unconfirmed = [...new Set(search.chunks.filter((c) => c.validityStatus === "nao_confirmada").map((c) => `${c.insurerName} — ${c.documentTitle} (${c.versionLabel})`))];
    if (unconfirmed.length) {
      retrieval.warnings.push(`Vigência não confirmada pelo gestor (o período informado inclui ${dateLabel}): ${unconfirmed.join("; ")}. Confira a data no documento.`);
    }
  }

  const finish = async (status: MessageStatus, text: string, sourceLabels: string[], model: string | null, error?: string) => {
    const [assistant] = await db
      .insert(messages)
      .values({ conversationId: conversation.id, role: "assistant", content: text, status, model, error, retrieval })
      .returning({ id: messages.id });
    const sources = sourceLabels.map((label) => toSourceView(label, byLabel.get(label)!));
    if (sources.length) {
      await db.insert(messageSources).values(
        sources.map((s, position) => {
          const chunk = byLabel.get(s.label)!;
          return { ...s, messageId: assistant.id, citationLabel: s.label, position, chunkId: chunk.id, excerpt: s.excerpt };
        }),
      );
    }
    emit({
      type: "fim",
      messageId: assistant.id,
      status,
      text,
      sources,
      warnings: retrieval.warnings,
      insurersWithoutDocuments: search.insurersWithoutDocuments,
    });
    return assistant.id;
  };

  // 3a. Sem trechos: não gasta IA; informa claramente.
  if (search.chunks.length === 0) {
    const parts = ["Não identificado na documentação consultada: nenhum documento aprovado e aplicável trouxe trechos relacionados à pergunta."];
    if (search.insurersInScope.length === 0) {
      parts.push(
        dateLabel
          ? `Não há na biblioteca versão aprovada vigente em ${dateLabel} para os filtros escolhidos. Peça ao gestor documental a versão das condições gerais daquela época (com as datas de vigência preenchidas).`
          : "Não há documentos aprovados para os filtros escolhidos (ramo, seguradoras ou produto).",
      );
    }
    if (search.insurersWithoutDocuments.length) parts.push(`Sem documentos aprovados: ${search.insurersWithoutDocuments.join(", ")}.`);
    parts.push("Tente reformular a pergunta, ampliar os filtros ou verificar se os documentos necessários foram enviados e aprovados.");
    await finish("sem_evidencia", parts.join("\n\n"), [], null);
    return;
  }

  // 3b. IA ainda não configurada: mostra os trechos mais relevantes encontrados.
  if (!aiOn) {
    await finish(
      "sem_ia",
      "A integração com a IA ainda não foi configurada neste servidor. Abaixo estão os trechos mais relevantes encontrados nos documentos aprovados, para consulta direta.",
      labels.slice(0, 8),
      null,
    );
    return;
  }

  // 4. Resposta fundamentada, em tempo real.
  emit({ type: "status", text: `Analisando ${search.chunks.length} trecho(s) de ${new Set(search.chunks.map((c) => c.insurerName)).size} seguradora(s)…` });
  const userMessage = buildUserMessage({
    question: input.question,
    lineName: line.name,
    mode: input.mode,
    insurersInScope: search.insurersInScope.map((s) => s.name),
    referenceDate: dateLabel,
    insurersWithoutVersionOnDate: search.insurersWithoutVersionOnDate,
    insurersWithoutChunks: search.insurersInScope.length > 1 ? search.insurersInScope.filter((s) => s.chunks === 0).map((s) => s.name) : [],
    insurersWithoutDocuments: search.insurersWithoutDocuments,
    relatedTerms: search.expansionTerms,
    chunks: search.chunks,
  });

  let answer;
  try {
    answer = await getLlm().answer(
      { model: settings.answerModel, effort: settings.effort, system: SYSTEM_PROMPT, user: userMessage },
      (delta) => emit({ type: "texto", delta }),
      signal,
    );
  } catch (error) {
    console.error("[consulta] falha na resposta da IA", error);
    if (error instanceof AnswerInterruptedError && error.usage) {
      await logUsage(user.id, null, "resposta", error.usage, "erro").catch((e) => console.error("[consulta] falha ao registrar consumo", e));
    }
    await finish("erro", "Não foi possível gerar a resposta agora. Tente novamente em alguns instantes.", [], settings.answerModel, String((error as Error)?.message ?? error).slice(0, 500));
    return;
  }

  if (answer.stopReason === "refusal") {
    await logUsage(user.id, null, "resposta", answer.usage, "recusa");
    await finish("erro", "A IA não conseguiu responder a esta pergunta. Reformule a pergunta ou consulte os documentos diretamente.", [], answer.usage.model);
    return;
  }

  const checked = validateCitations(answer.text, new Set(labels));
  retrieval.invalidCitations = checked.invalid;
  if (checked.invalid.length) {
    retrieval.warnings.push("Algumas referências geradas pela IA não correspondiam aos trechos consultados e foram removidas.");
  }
  if (checked.cited.length === 0) {
    retrieval.warnings.push("A resposta não citou nenhuma fonte: trate o conteúdo com cautela e confira nos documentos.");
  }
  if (answer.stopReason === "max_tokens") retrieval.warnings.push("A resposta foi interrompida por ser longa demais.");

  const finalStatus: MessageStatus = checked.cited.length ? "concluida" : "sem_evidencia";
  const messageId = await finish(finalStatus, checked.text, checked.cited, answer.usage.model);
  await logUsage(user.id, messageId, "resposta", answer.usage, "ok");
  // Só respostas completas e com fontes entram no reaproveitamento da equipe.
  if (reuse && finalStatus === "concluida" && answer.stopReason !== "max_tokens") {
    reuse.embedding ??= await questionEmbedding(input.question);
    await indexAnswer({ messageId, lineId: input.lineId, ...reuse }).catch((e) => console.error("[consulta] falha ao indexar a resposta", e));
  }
  await writeAudit({ action: "ai.consult", actorUserId: user.id, targetType: "message", targetId: messageId, details: { chunks: search.chunks.length, cited: checked.cited.length } });
}
