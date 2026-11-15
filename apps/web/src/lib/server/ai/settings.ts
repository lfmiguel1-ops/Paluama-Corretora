import "server-only";
import { eq } from "drizzle-orm";
import { getDb, systemSettings } from "@paluama/db";

/**
 * Parâmetros da IA. Ficam em system_settings (chave "ai"), com estes valores padrão.
 * A tela para alterá-los vem na Etapa 6 (Administração).
 */
export interface AiSettings {
  /** Modelo das respostas (interpretação contratual). */
  answerModel: string;
  /** Modelo das tarefas auxiliares (análise da pergunta). */
  auxModel: string;
  /** Profundidade do raciocínio nas respostas: low | medium | high. */
  effort: "low" | "medium" | "high";
  /** Máximo de trechos enviados por pergunta. */
  maxChunks: number;
  /** Consultas com IA por funcionário por dia. */
  dailyQueriesPerUser: number;
  /** Teto de gasto mensal estimado com a API, em dólares. Ao atingir, novas consultas são bloqueadas. */
  monthlyBudgetUsd: number;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  answerModel: "claude-opus-5-5",
  auxModel: "claude-haiku-5-5",
  effort: "medium",
  maxChunks: 18,
  dailyQueriesPerUser: 60,
  monthlyBudgetUsd: 300,
};

export async function getAiSettings(): Promise<AiSettings> {
  const row = await getDb().query.systemSettings.findFirst({ where: eq(systemSettings.key, "ai") });
  return { ...DEFAULT_AI_SETTINGS, ...((row?.value as Partial<AiSettings> | undefined) ?? {}) };
}

/** Preços por milhão de tokens (US$), para estimativa de custo. Conferir na tabela oficial periodicamente. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export interface UsageRecord {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  durationMs: number;
}

/** Custo estimado em US$. Modelo desconhecido usa o preço do Opus (estimativa conservadora). */
export function estimateCostUsd(u: UsageRecord): number {
  const p = PRICES[u.model] ?? PRICES["claude-opus-5-5"];
  return (
    (u.inputTokens * p.input + u.outputTokens * p.output + u.cacheReadTokens * p.cacheRead + u.cacheWriteTokens * p.cacheWrite) /
    1_000_000
  );
}

export function isAiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}
