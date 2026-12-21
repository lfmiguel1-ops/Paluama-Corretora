/**
 * Inteligência (Etapa 4): glossário, consultas, respostas, fontes, avaliações e consumo da IA.
 */
import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { documentChunks, documentVersions, insuranceLines } from "./library";

/**
 * Termos do mercado segurador e termos RELACIONADOS (não necessariamente equivalentes).
 * Ex.: "alagamento" → "inundação", "danos por água", "rompimento de tubulação".
 * Servem para ampliar a busca; a resposta nunca presume que tenham o mesmo tratamento contratual.
 */
export const glossaryTerms = pgTable(
  "glossary_terms",
  {
    id: uuid().primaryKey().defaultRandom(),
    term: text().notNull(),
    relatedTerms: text().array().notNull().default(sql`'{}'::text[]`),
    note: text(),
    active: boolean().notNull().default(true),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("glossary_terms_term_unique").on(sql`lower(${t.term})`)],
);

export const CONSULT_MODES = ["todas", "comparar", "uma", "clausula"] as const;
export type ConsultMode = (typeof CONSULT_MODES)[number];

export interface ConsultFilters {
  lineId: string;
  insurerIds: string[];
  productId: string | null;
  mode: ConsultMode;
  includeHistorical: boolean;
  /**
   * Data da contratação/renovação da apólice (AAAA-MM-DD). Quando informada, cada documento é
   * consultado só na versão vigente nessa data (inclusive versões já marcadas como histórico).
   */
  referenceDate?: string | null;
}

export const conversations = pgTable(
  "conversations",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text().notNull(),
    lineId: uuid().references(() => insuranceLines.id, { onDelete: "set null" }),
    filters: jsonb().$type<ConsultFilters>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversations_user_idx").on(t.userId, t.createdAt)],
);

export type MessageStatus = "concluida" | "sem_evidencia" | "erro" | "sem_ia";

export interface RetrievalInfo {
  analysis: Record<string, unknown> | null;
  chunksSent: number;
  insurersInScope: Array<{ id: string; name: string; chunks: number }>;
  insurersWithoutDocuments: string[];
  invalidCitations: string[];
  warnings: string[];
}

export const messages = pgTable(
  "messages",
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid()
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text().$type<"user" | "assistant">().notNull(),
    content: text().notNull(),
    status: text().$type<MessageStatus>(),
    model: text(),
    error: text(),
    retrieval: jsonb().$type<RetrievalInfo>(),
    /** Resposta reaproveitada de uma consulta anterior (sem nova chamada à IA). */
    reusedFromMessageId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("messages_conversation_idx").on(t.conversationId, t.createdAt),
    check("messages_role_check", sql`${t.role} in ('user','assistant')`),
  ],
);

/**
 * Fontes citadas numa resposta. Guardam uma "fotografia" dos dados da fonte, para a referência
 * continuar válida mesmo que o documento seja reprocessado depois.
 */
export const messageSources = pgTable(
  "message_sources",
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    citationLabel: text().notNull(),
    position: integer().notNull(),
    chunkId: uuid().references(() => documentChunks.id, { onDelete: "set null" }),
    versionId: uuid().references(() => documentVersions.id, { onDelete: "set null" }),
    insurerName: text().notNull(),
    productNames: text(),
    documentTitle: text().notNull(),
    documentType: text().notNull(),
    versionLabel: text().notNull(),
    validityStatus: text().notNull(),
    pageStart: integer().notNull(),
    pageEnd: integer().notNull(),
    printedPageStart: text(),
    sectionTitle: text(),
    excerpt: text().notNull(),
  },
  (t) => [index("message_sources_message_idx").on(t.messageId, t.position)],
);

export const answerFeedback = pgTable(
  "answer_feedback",
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rating: text().$type<"util" | "nao_util" | "incorreta">().notNull(),
    comment: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("answer_feedback_unique").on(t.messageId, t.userId),
    check("answer_feedback_rating_check", sql`${t.rating} in ('util','nao_util','incorreta')`),
  ],
);

/** Consumo da API de IA: base para custos, limites e relatórios. */
export const aiUsageLogs = pgTable(
  "ai_usage_logs",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    messageId: uuid().references(() => messages.id, { onDelete: "set null" }),
    operation: text().$type<"analise_pergunta" | "resposta">().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    costUsd: numeric({ precision: 12, scale: 6 }).notNull().default("0"),
    status: text().$type<"ok" | "erro" | "recusa">().notNull(),
    durationMs: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_usage_logs_created_idx").on(t.createdAt),
    index("ai_usage_logs_user_idx").on(t.userId, t.createdAt),
  ],
);

/**
 * Link interno para uma resposta salva: só funcionários logados e autorizados abrem.
 * Quem criou pode revogar. Nunca torna documentos ou respostas públicos.
 */
export const sharedAnswers = pgTable(
  "shared_answers",
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    createdBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index("shared_answers_message_idx").on(t.messageId)],
);

/** Registro de cada envio de resposta por e-mail (sem o conteúdo da resposta). */
export const emailDeliveryLogs = pgTable(
  "email_delivery_logs",
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid().references(() => messages.id, { onDelete: "set null" }),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    recipients: text().array().notNull(),
    subject: text().notNull(),
    status: text().$type<"enviado" | "falhou">().notNull(),
    error: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_delivery_logs_user_idx").on(t.userId, t.createdAt),
    check("email_delivery_logs_status_check", sql`${t.status} in ('enviado','falhou')`),
  ],
);

/**
 * Índice das respostas que podem ser reaproveitadas por toda a equipe (sem o nome de quem perguntou).
 * Uma resposta só é reaproveitada no mesmo escopo (ramo, seguradoras, modo, data da contratação) e se
 * a biblioteca daquele escopo não mudou desde então (mesma "impressão digital" das versões aprovadas).
 */
export const answerIndex = pgTable(
  "answer_index",
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid()
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    lineId: uuid().references(() => insuranceLines.id, { onDelete: "cascade" }),
    /** Ramo + seguradoras + produto + modo + data/histórico, em texto. */
    scopeKey: text().notNull(),
    /** Pergunta sem acentos, maiúsculas e pontuação. */
    questionNorm: text().notNull(),
    questionEmbedding: vector({ dimensions: 768 }),
    /** Impressão digital das versões aprovadas no escopo quando a resposta foi dada. */
    fingerprint: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("answer_index_message_unique").on(t.messageId),
    index("answer_index_scope_idx").on(t.scopeKey, t.questionNorm),
    index("answer_index_line_idx").on(t.lineId, t.createdAt),
    index("answer_index_embedding_idx").using("hnsw", t.questionEmbedding.op("vector_cosine_ops")),
  ],
);
