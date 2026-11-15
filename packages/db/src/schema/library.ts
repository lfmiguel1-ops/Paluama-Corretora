/**
 * Biblioteca documental (Etapa 3): catálogo de seguradoras/ramos/produtos e documentos.
 *
 * Um DOCUMENTO é a peça lógica (ex.: "Condições Gerais – Empresarial – Seguradora X").
 * Cada arquivo enviado vira uma VERSÃO; versões nunca são apagadas nem substituídas sozinhas.
 * Cada versão tem PÁGINAS (texto por página física) e TRECHOS (unidades de busca).
 *
 * Os três estados da versão são independentes:
 *   processing_status: recebido → em_processamento → processado | erro
 *   approval_status:   aguardando_revisao → aprovado | rejeitado
 *   validity_status:   nao_confirmada | vigente | historico
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------

export const insurers = pgTable(
  "insurers",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    legalName: text(),
    susepCode: text(),
    website: text(),
    active: boolean().notNull().default(true),
    notes: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex("insurers_name_unique").on(sql`lower(${t.name})`)],
);

/** Ramos de seguro (Automóvel, Residencial, Empresarial...). Cadastrados pelo painel. */
export const insuranceLines = pgTable(
  "insurance_lines",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    description: text(),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("insurance_lines_name_unique").on(sql`lower(${t.name})`)],
);

/** Modalidades dentro de um ramo (ex.: Vida → Individual, Coletivo). */
export const insuranceModalities = pgTable(
  "insurance_modalities",
  {
    id: uuid().primaryKey().defaultRandom(),
    lineId: uuid()
      .notNull()
      .references(() => insuranceLines.id, { onDelete: "restrict" }),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("insurance_modalities_line_name_unique").on(t.lineId, sql`lower(${t.name})`)],
);

/** Produto de uma seguradora em um ramo. É o que liga seguradoras a ramos. */
export const insuranceProducts = pgTable(
  "insurance_products",
  {
    id: uuid().primaryKey().defaultRandom(),
    insurerId: uuid()
      .notNull()
      .references(() => insurers.id, { onDelete: "restrict" }),
    lineId: uuid()
      .notNull()
      .references(() => insuranceLines.id, { onDelete: "restrict" }),
    modalityId: uuid().references(() => insuranceModalities.id, { onDelete: "restrict" }),
    name: text().notNull(),
    code: text(),
    active: boolean().notNull().default(true),
    notes: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("insurance_products_unique").on(t.insurerId, t.lineId, sql`lower(${t.name})`),
    index("insurance_products_line_idx").on(t.lineId),
  ],
);

// ---------------------------------------------------------------------------
// Documentos
// ---------------------------------------------------------------------------

export const DOCUMENT_TYPES = [
  "condicoes_gerais",
  "condicoes_especiais",
  "condicoes_particulares",
  "manual_tecnico",
  "clausula_adicional",
  "endosso_padronizado",
  "tabela_coberturas",
  "complementar",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const documents = pgTable(
  "documents",
  {
    id: uuid().primaryKey().defaultRandom(),
    insurerId: uuid()
      .notNull()
      .references(() => insurers.id, { onDelete: "restrict" }),
    lineId: uuid()
      .notNull()
      .references(() => insuranceLines.id, { onDelete: "restrict" }),
    modalityId: uuid().references(() => insuranceModalities.id, { onDelete: "restrict" }),
    documentType: text().$type<DocumentType>().notNull(),
    title: text().notNull(),
    /** Código ou identificação do documento (ex.: nº do processo SUSEP), quando houver. */
    code: text(),
    notes: text(),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("documents_insurer_line_idx").on(t.insurerId, t.lineId),
    check(
      "documents_type_check",
      sql`${t.documentType} in ('condicoes_gerais','condicoes_especiais','condicoes_particulares','manual_tecnico','clausula_adicional','endosso_padronizado','tabela_coberturas','complementar')`,
    ),
  ],
);

/** Um documento pode valer para vários produtos (ex.: condições gerais compartilhadas). */
export const documentProducts = pgTable(
  "document_products",
  {
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    productId: uuid()
      .notNull()
      .references(() => insuranceProducts.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.productId] }), index("document_products_product_idx").on(t.productId)],
);

export const PROCESSING_STATUSES = ["recebido", "em_processamento", "processado", "erro"] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export const APPROVAL_STATUSES = ["aguardando_revisao", "aprovado", "rejeitado"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const VALIDITY_STATUSES = ["nao_confirmada", "vigente", "historico"] as const;
export type ValidityStatus = (typeof VALIDITY_STATUSES)[number];
export const QUALITY_STATUSES = ["apto", "apto_com_ressalvas", "falha_critica"] as const;
export type QualityStatus = (typeof QUALITY_STATUSES)[number];

export interface QualitySummary {
  pageCount: number;
  digitalPages: number;
  ocrPages: number;
  emptyPages: number;
  lowConfidencePages: number[];
  criticalPages: number[];
  pagesWithTables: number[];
  pagesWithLowConfidenceValues: number[];
  averageOcrConfidence: number | null;
  totalCharacters: number;
  chunkCount: number;
  sectionCount: number;
  messages: string[];
}

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid().primaryKey().defaultRandom(),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "restrict" }),
    versionLabel: text().notNull(),
    publishedAt: date(),
    validFrom: date(),
    validUntil: date(),
    sourceType: text().$type<"upload" | "url">().notNull().default("upload"),
    sourceUrl: text(),
    /** Endereço final após redirecionamentos (importação por URL). */
    sourceFinalUrl: text(),
    /** Data em que o arquivo foi capturado da URL. */
    sourceCapturedAt: timestamp({ withTimezone: true }),
    originalFilename: text().notNull(),
    sha256: text().notNull(),
    fileSize: bigint({ mode: "number" }).notNull(),
    pageCount: integer(),
    /** Caminho relativo dentro da pasta privada de armazenamento (STORAGE_DIR). */
    storageKey: text().notNull(),
    processingStatus: text().$type<ProcessingStatus>().notNull().default("recebido"),
    processingError: text(),
    processingAttempts: integer().notNull().default(0),
    processingStartedAt: timestamp({ withTimezone: true }),
    processedAt: timestamp({ withTimezone: true }),
    qualityStatus: text().$type<QualityStatus>(),
    qualitySummary: jsonb().$type<QualitySummary>(),
    approvalStatus: text().$type<ApprovalStatus>().notNull().default("aguardando_revisao"),
    approvedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }),
    validityStatus: text().$type<ValidityStatus>().notNull().default("nao_confirmada"),
    notes: text(),
    uploadedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    // Detecção de duplicados: o mesmo arquivo nunca entra duas vezes.
    uniqueIndex("document_versions_sha256_unique").on(t.sha256),
    index("document_versions_document_idx").on(t.documentId, t.createdAt),
    index("document_versions_processing_idx").on(t.processingStatus),
    check("document_versions_processing_check", sql`${t.processingStatus} in ('recebido','em_processamento','processado','erro')`),
    check("document_versions_approval_check", sql`${t.approvalStatus} in ('aguardando_revisao','aprovado','rejeitado')`),
    check("document_versions_validity_check", sql`${t.validityStatus} in ('nao_confirmada','vigente','historico')`),
    check(
      "document_versions_quality_check",
      sql`${t.qualityStatus} is null or ${t.qualityStatus} in ('apto','apto_com_ressalvas','falha_critica')`,
    ),
    check("document_versions_source_check", sql`${t.sourceType} in ('upload','url')`),
    check(
      "document_versions_validity_dates_check",
      sql`${t.validFrom} is null or ${t.validUntil} is null or ${t.validFrom} <= ${t.validUntil}`,
    ),
  ],
);

export type PageFlag =
  | "pagina_vazia"
  | "ocr_baixa_confianca"
  | "ocr_critico"
  | "possivel_tabela"
  | "valores_baixa_confianca"
  | "texto_ruidoso";

/** Texto de cada página física do PDF (página 1 = primeira folha do arquivo). */
export const documentPages = pgTable(
  "document_pages",
  {
    id: uuid().primaryKey().defaultRandom(),
    versionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    pageNumber: integer().notNull(),
    /** Número impresso na folha, quando diferente da posição física. */
    printedPageLabel: text(),
    text: text().notNull().default(""),
    extractionMethod: text().$type<"texto_digital" | "ocr" | "vazia">().notNull(),
    ocrConfidence: real(),
    charCount: integer().notNull().default(0),
    flags: jsonb().$type<PageFlag[]>().notNull().default([]),
  },
  (t) => [uniqueIndex("document_pages_version_page_unique").on(t.versionId, t.pageNumber)],
);

/** Trechos contextualizados usados na busca (textual agora; semântica na Etapa 4). */
export const documentChunks = pgTable(
  "document_chunks",
  {
    id: uuid().primaryKey().defaultRandom(),
    versionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    chunkIndex: integer().notNull(),
    pageStart: integer().notNull(),
    pageEnd: integer().notNull(),
    sectionTitle: text(),
    /** Cabeçalho de contexto: seguradora › ramo › documento › seção. */
    contextHeader: text().notNull(),
    content: text().notNull(),
    wordCount: integer().notNull(),
    /** Vetor de significado (modelo local multilingual-e5-base, 768 dimensões). Null até ser calculado. */
    embedding: vector({ dimensions: 768 }),
    searchVector: tsvector().generatedAlwaysAs(
      sql`setweight(to_tsvector('portuguese', coalesce(section_title, '')), 'A') || to_tsvector('portuguese', content)`,
    ),
  },
  (t) => [
    uniqueIndex("document_chunks_version_index_unique").on(t.versionId, t.chunkIndex),
    index("document_chunks_search_idx").using("gin", t.searchVector),
    index("document_chunks_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

/** Histórico de cada tentativa de processamento (a fila em si fica no pg-boss). */
export const documentProcessingJobs = pgTable(
  "document_processing_jobs",
  {
    id: uuid().primaryKey().defaultRandom(),
    versionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    status: text().$type<"executando" | "concluido" | "erro">().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp({ withTimezone: true }),
    error: text(),
    /** Etapas executadas e tempos (sem conteúdo do documento). */
    log: jsonb().$type<Array<{ step: string; ms: number; info?: string }>>().notNull().default([]),
  },
  (t) => [index("document_processing_jobs_version_idx").on(t.versionId, t.startedAt)],
);

/** Decisões de revisão (aprovar, rejeitar, pedir reprocessamento), com quem e quando. */
export const documentApprovals = pgTable(
  "document_approvals",
  {
    id: uuid().primaryKey().defaultRandom(),
    versionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    decision: text().$type<"aprovado" | "rejeitado" | "reprocessar" | "historico" | "vigencia">().notNull(),
    comment: text(),
    decidedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("document_approvals_version_idx").on(t.versionId, t.decidedAt)],
);

/**
 * Endereços públicos monitorados: o sistema verifica periodicamente se o arquivo na origem mudou.
 * Nunca substitui a versão aprovada: só avisa a equipe para revisar.
 */
export const documentSources = pgTable(
  "document_sources",
  {
    id: uuid().primaryKey().defaultRandom(),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    url: text().notNull(),
    active: boolean().notNull().default(true),
    lastCheckedAt: timestamp({ withTimezone: true }),
    lastStatus: text().$type<"igual" | "alterado" | "erro">(),
    lastError: text(),
    lastRemoteSha256: text(),
    changeDetectedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("document_sources_document_url_unique").on(t.documentId, t.url),
    check("document_sources_status_check", sql`${t.lastStatus} is null or ${t.lastStatus} in ('igual','alterado','erro')`),
  ],
);
