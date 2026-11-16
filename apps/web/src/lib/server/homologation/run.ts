import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { aiUsageLogs, getDb, insurers, insuranceLines, type ConsultFilters } from "@paluama/db";
import { ConsultError, runConsult, type ConsultEvent } from "../ai/consult";
import { hybridSearch, normalize } from "../ai/search";
import { getAiSettings, isAiConfigured } from "../ai/settings";
import { evaluate, passed, type Checks, type EvaluatedSource } from "./evaluate";
import type { QuestionRow } from "./questions";

/** Quantos trechos a tela sem IA mostra (os mesmos usados na conferência). */
export const TRECHOS_SEM_IA = 8;

export interface HomologationResult {
  row: QuestionRow;
  /** concluida | sem_evidencia | erro | sem_ia | trechos | nao_executada */
  status: string;
  text: string;
  sources: EvaluatedSource[];
  warnings: string[];
  model: string | null;
  durationMs: number;
  costUsd: number;
  checks: Checks | null;
  passed: boolean | null;
  error: string | null;
}

export interface HomologationOptions {
  /** Quem roda a homologação (as consultas ficam no histórico dessa pessoa). */
  user: { id: string; role: string };
  withAi: boolean;
  /** Modelo das respostas só para esta rodada (ex.: comparar Opus × Sonnet). */
  answerModel?: string;
  onProgress?: (done: number, total: number, result: HomologationResult) => void;
}

async function lookups() {
  const db = getDb();
  const [lines, ins] = await Promise.all([
    db.select({ id: insuranceLines.id, name: insuranceLines.name }).from(insuranceLines),
    db.select({ id: insurers.id, name: insurers.name }).from(insurers),
  ]);
  const byName = (list: Array<{ id: string; name: string }>) => new Map(list.map((x) => [normalize(x.name).trim(), x.id]));
  return { lines: byName(lines), insurers: byName(ins) };
}

async function costSince(userId: string, since: Date): Promise<number> {
  const [r] = await getDb()
    .select({ total: sql<string>`coalesce(sum(cost_usd), 0)::text` })
    .from(aiUsageLogs)
    .where(and(eq(aiUsageLogs.userId, userId), gte(aiUsageLogs.createdAt, since)));
  return Number(r?.total ?? 0);
}

function empty(row: QuestionRow, status: string, error: string): HomologationResult {
  return { row, status, text: "", sources: [], warnings: [], model: null, durationMs: 0, costUsd: 0, checks: null, passed: null, error };
}

/**
 * Roda a planilha de perguntas no sistema, uma a uma, e confere cada resultado.
 * Com IA: o mesmo caminho da tela de consulta (análise → busca → resposta → citações conferidas).
 * Sem IA: só a busca, sem custo — mostra se os trechos certos aparecem entre os primeiros.
 */
export async function runHomologation(rows: QuestionRow[], opts: HomologationOptions): Promise<HomologationResult[]> {
  if (opts.withAi && !isAiConfigured()) {
    throw new Error("A chave da API (ANTHROPIC_API_KEY) não está configurada neste servidor. Rode sem IA (--sem-ia) ou configure a chave no .env.");
  }
  const names = await lookups();
  const settings = await getAiSettings();
  const results: HomologationResult[] = [];
  let stopReason: string | null = null;

  for (const row of rows) {
    let result: HomologationResult;
    const lineId = names.lines.get(normalize(row.lineName).trim());
    const insurerIds = row.insurerNames.map((n) => names.insurers.get(normalize(n).trim()));
    const missing = row.insurerNames.filter((_, i) => !insurerIds[i]);

    if (stopReason) result = empty(row, "nao_executada", stopReason);
    else if (!lineId) result = empty(row, "erro", `Ramo "${row.lineName}" não está cadastrado.`);
    else if (missing.length) result = empty(row, "erro", `Seguradora(s) não cadastrada(s): ${missing.join(", ")}.`);
    else if (opts.withAi) {
      const started = new Date();
      const events: ConsultEvent[] = [];
      try {
        await runConsult(
          opts.user,
          { question: row.question, lineId, insurerIds: insurerIds as string[], mode: row.mode, referenceDate: row.referenceDate },
          (e) => events.push(e),
          undefined,
          { answerModel: opts.answerModel, ignoreDailyLimit: true },
        );
        const end = events.find((e): e is Extract<ConsultEvent, { type: "fim" }> => e.type === "fim");
        if (!end) throw new Error("A consulta terminou sem resultado.");
        const answered = end.status === "concluida" ? true : end.status === "sem_evidencia" ? false : null;
        const checks = evaluate(row, { answered, text: end.text, sources: end.sources });
        result = {
          row,
          status: end.status,
          text: end.text,
          sources: end.sources,
          warnings: end.warnings,
          model: opts.answerModel ?? settings.answerModel,
          durationMs: Date.now() - started.getTime(),
          costUsd: await costSince(opts.user.id, started),
          checks,
          passed: end.status === "erro" ? false : passed(checks, row),
          error: end.status === "erro" ? end.text : null,
        };
      } catch (error) {
        const message = error instanceof ConsultError ? error.message : String((error as Error)?.message ?? error);
        result = { ...empty(row, "erro", message), durationMs: Date.now() - started.getTime(), costUsd: await costSince(opts.user.id, started) };
        // Teto mensal atingido: não adianta continuar.
        if (/limite mensal/i.test(message)) stopReason = message;
      }
    } else {
      const started = Date.now();
      const filters: ConsultFilters = { lineId, insurerIds: insurerIds as string[], productId: null, mode: row.mode, includeHistorical: false, referenceDate: row.referenceDate };
      const search = await hybridSearch({ question: row.question, filters, maxChunks: settings.maxChunks });
      const sources: EvaluatedSource[] = search.chunks.slice(0, TRECHOS_SEM_IA).map((c, i) => ({
        label: `T${i + 1}`,
        insurerName: c.insurerName,
        documentTitle: c.documentTitle,
        versionLabel: c.versionLabel,
        pageStart: c.pageStart,
        pageEnd: c.pageEnd,
        printedPageStart: c.printedPageStart,
        sectionTitle: c.sectionTitle,
        excerpt: c.content,
      }));
      // Sem IA não há "resposta": a situação esperada não é conferida, só os trechos.
      const checks = evaluate(row, { answered: null, text: "", sources });
      result = {
        row,
        status: sources.length ? "trechos" : "sem_evidencia",
        text: "",
        sources,
        warnings: search.warnings,
        model: null,
        durationMs: Date.now() - started,
        costUsd: 0,
        checks,
        passed: row.expectNoAnswer ? null : passed(checks, row),
        error: null,
      };
    }
    results.push(result);
    opts.onProgress?.(results.length, rows.length, result);
  }
  return results;
}

export interface HomologationSummary {
  total: number;
  executed: number;
  passed: number;
  failed: number;
  notApplicable: number;
  errors: number;
  documentHits: number;
  documentChecked: number;
  pageHits: number;
  pageChecked: number;
  totalCostUsd: number;
  avgCostUsd: number;
  avgSeconds: number;
  maxSeconds: number;
}

export function summarize(results: HomologationResult[]): HomologationSummary {
  const executed = results.filter((r) => r.status !== "nao_executada");
  const timed = executed.filter((r) => r.durationMs > 0);
  const totalCostUsd = executed.reduce((s, r) => s + r.costUsd, 0);
  const docChecked = executed.filter((r) => r.checks?.documentOk != null);
  const pageChecked = executed.filter((r) => r.checks?.pageOk != null);
  return {
    total: results.length,
    executed: executed.length,
    passed: executed.filter((r) => r.passed === true).length,
    failed: executed.filter((r) => r.passed === false).length,
    notApplicable: executed.filter((r) => r.passed == null).length,
    errors: executed.filter((r) => r.status === "erro").length,
    documentHits: docChecked.filter((r) => r.checks!.documentOk).length,
    documentChecked: docChecked.length,
    pageHits: pageChecked.filter((r) => r.checks!.pageOk).length,
    pageChecked: pageChecked.length,
    totalCostUsd,
    avgCostUsd: executed.length ? totalCostUsd / executed.length : 0,
    avgSeconds: timed.length ? timed.reduce((s, r) => s + r.durationMs, 0) / timed.length / 1000 : 0,
    maxSeconds: timed.length ? Math.max(...timed.map((r) => r.durationMs)) / 1000 : 0,
  };
}
