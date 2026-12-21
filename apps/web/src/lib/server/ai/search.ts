import "server-only";
import { eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb, glossaryTerms, insurers, type ConsultFilters, type ValidityStatus } from "@paluama/db";
import { embedQuery, toSqlVector } from "@paluama/core/embeddings";

/**
 * Busca híbrida nos documentos APROVADOS:
 *  - textual (PostgreSQL, português) com a pergunta + termos relacionados do glossário e da análise;
 *  - por significado (pgvector, modelo local);
 *  - combinação por "Reciprocal Rank Fusion" (RRF), vigentes primeiro;
 *  - em comparações, cada seguradora tem a sua cota de trechos.
 */

export interface RetrievedChunk {
  id: string;
  versionId: string;
  content: string;
  contextHeader: string;
  sectionTitle: string | null;
  pageStart: number;
  pageEnd: number;
  printedPageStart: string | null;
  insurerId: string;
  insurerName: string;
  documentTitle: string;
  documentType: string;
  versionLabel: string;
  validityStatus: ValidityStatus;
  validFrom: string | null;
  validUntil: string | null;
  productNames: string | null;
  score: number;
}

export interface SearchResult {
  chunks: RetrievedChunk[];
  insurersInScope: Array<{ id: string; name: string; chunks: number }>;
  insurersWithoutDocuments: string[];
  /** Com data de referência: seguradoras com documentos, mas sem versão vigente naquela data. */
  insurersWithoutVersionOnDate: string[];
  expansionTerms: string[];
  warnings: string[];
}

const RRF_K = 60;
/** Máximo de trechos numa pesquisa em todas as seguradoras (controla o custo por pergunta). */
const MAX_CHUNKS_ALL_INSURERS = 60;
/** Mínimo de trechos de cada seguradora quando a pergunta envolve várias. */
const MIN_PER_INSURER = 3;
const PER_QUERY = 24;

export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Termos do glossário presentes na pergunta → o termo e todos os relacionados. */
export async function glossaryExpansion(question: string): Promise<string[]> {
  const q = normalize(question);
  const rows = await getDb().select().from(glossaryTerms).where(eq(glossaryTerms.active, true));
  const out = new Set<string>();
  for (const row of rows) {
    const all = [row.term, ...row.relatedTerms];
    if (all.some((t) => t.trim() && q.includes(normalize(t.trim())))) all.forEach((t) => t.trim() && out.add(t.trim()));
  }
  return [...out];
}

/** Combinação de várias listas ordenadas (RRF): quem aparece bem em mais de uma lista sobe. */
export function reciprocalRankFusion(lists: string[][]): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1)));
  }
  return scores;
}

/**
 * De cada documento, a versão aprovada vigente na data (início ≤ data ≤ fim, ou sem fim).
 * Se houver mais de uma, vale a de início mais recente. Versões sem data de início não entram.
 */
function versionsOnDate(date: string): SQL {
  return sql`select distinct on (v2.document_id) v2.id from document_versions v2
    where v2.approval_status = 'aprovado' and v2.processing_status = 'processado'
      and v2.valid_from <= ${date}::date and (v2.valid_until is null or v2.valid_until >= ${date}::date)
    order by v2.document_id, v2.valid_from desc, v2.approved_at desc nulls last`;
}

/** O que falta para responder pela data: seguradoras sem versão na data e versões sem data de vigência. */
async function dateCoverage(filters: ConsultFilters, scopeIds: string[]) {
  const all = await insurersWithDocuments({ ...filters, referenceDate: null, includeHistorical: true });
  const missing = all.filter((i) => !scopeIds.includes(i.id)).map((i) => i.name);
  const parts: SQL[] = [sql`dv.approval_status = 'aprovado'`, sql`dv.valid_from is null`, sql`d.line_id = ${filters.lineId}`];
  if (filters.insurerIds.length) parts.push(sql`d.insurer_id in ${filters.insurerIds}`);
  const [undated] = (
    await getDb().execute<{ n: number }>(sql`select count(*)::int as n from document_versions dv join documents d on d.id = dv.document_id where ${sql.join(parts, sql` and `)}`)
  ).rows;
  return { missing, undated: undated?.n ?? 0 };
}

function baseFilters(filters: ConsultFilters, insurerId: string | null): SQL {
  const parts: SQL[] = [
    sql`dv.approval_status = 'aprovado'`,
    sql`dv.processing_status = 'processado'`,
    sql`d.line_id = ${filters.lineId}`,
  ];
  if (filters.referenceDate) parts.push(sql`dv.id in (${versionsOnDate(filters.referenceDate)})`);
  else if (!filters.includeHistorical) parts.push(sql`dv.validity_status <> 'historico'`);
  if (insurerId) parts.push(sql`d.insurer_id = ${insurerId}`);
  else if (filters.insurerIds.length) parts.push(sql`d.insurer_id in ${filters.insurerIds}`);
  if (filters.productId) {
    parts.push(sql`exists (select 1 from document_products dp where dp.document_id = d.id and dp.product_id = ${filters.productId})`);
  }
  return sql.join(parts, sql` and `);
}

/** Seguradoras com documentos aprovados dentro dos filtros. */
async function insurersWithDocuments(filters: ConsultFilters) {
  const rows = await getDb().execute<{ id: string; name: string }>(sql`
    select distinct i.id, i.name
    from document_versions dv
    join documents d on d.id = dv.document_id
    join insurers i on i.id = d.insurer_id
    where ${baseFilters(filters, null)}
    order by i.name`);
  return rows.rows;
}

function textQuery(question: string, terms: string[]): SQL {
  // Palavras da pergunta ligadas por "OU" (perguntas naturais raramente batem em todas as palavras),
  // mais cada termo relacionado como expressão exata.
  const parts: SQL[] = [sql`nullif(replace(plainto_tsquery('portuguese', ${question})::text, ' & ', ' | '), '')::tsquery`];
  for (const term of terms.slice(0, 20)) parts.push(sql`phraseto_tsquery('portuguese', ${term})`);
  return sql.join(
    parts.map((p) => sql`coalesce(${p}, ''::tsquery)`),
    sql` || `,
  );
}

async function rankedIds(filters: ConsultFilters, insurerId: string | null, question: string, terms: string[], vector: number[] | null) {
  const db = getDb();
  const textRows = await db.execute<{ id: string }>(sql`
    with q as (select ${textQuery(question, terms)} as query)
    select c.id
    from document_chunks c
    join document_versions dv on dv.id = c.version_id
    join documents d on d.id = dv.document_id, q
    where ${baseFilters(filters, insurerId)} and c.search_vector @@ q.query
    order by ts_rank_cd(c.search_vector, q.query) desc
    limit ${PER_QUERY}`);
  let vectorIds: string[] = [];
  if (vector) {
    const vectorRows = await db.transaction(async (tx) => {
      await tx.execute(sql`set local hnsw.ef_search = 200`);
      // pgvector 0.8+: continua procurando quando os filtros descartam vizinhos.
      const hasIterative = await tx.execute<{ v: string | null }>(sql`select current_setting('hnsw.iterative_scan', true) as v`);
      if (hasIterative.rows[0]?.v !== null && hasIterative.rows[0]?.v !== undefined) {
        await tx.execute(sql`set local hnsw.iterative_scan = 'relaxed_order'`);
      }
      return tx.execute<{ id: string }>(sql`
        select c.id
        from document_chunks c
        join document_versions dv on dv.id = c.version_id
        join documents d on d.id = dv.document_id
        where ${baseFilters(filters, insurerId)} and c.embedding is not null
        order by c.embedding <=> ${toSqlVector(vector)}::vector
        limit ${PER_QUERY}`);
    });
    vectorIds = vectorRows.rows.map((r) => r.id);
  }
  return [textRows.rows.map((r) => r.id), vectorIds];
}

async function loadChunks(ids: string[]): Promise<Omit<RetrievedChunk, "score">[]> {
  if (ids.length === 0) return [];
  const rows = await getDb().execute<Omit<RetrievedChunk, "score">>(sql`
    select c.id, c.version_id as "versionId", c.content, c.context_header as "contextHeader",
           c.section_title as "sectionTitle", c.page_start as "pageStart", c.page_end as "pageEnd",
           p.printed_page_label as "printedPageStart",
           i.id as "insurerId", i.name as "insurerName", d.title as "documentTitle", d.document_type as "documentType",
           dv.version_label as "versionLabel", dv.validity_status as "validityStatus",
           dv.valid_from::text as "validFrom", dv.valid_until::text as "validUntil",
           (select string_agg(ip.name, ', ' order by ip.name) from document_products dp
              join insurance_products ip on ip.id = dp.product_id where dp.document_id = d.id) as "productNames"
    from document_chunks c
    join document_versions dv on dv.id = c.version_id
    join documents d on d.id = dv.document_id
    join insurers i on i.id = d.insurer_id
    left join document_pages p on p.version_id = c.version_id and p.page_number = c.page_start
    where c.id in ${ids}`);
  return rows.rows;
}

export interface SearchOptions {
  question: string;
  filters: ConsultFilters;
  extraTerms?: string[];
  /** Máximo de trechos enviados ao modelo. */
  maxChunks?: number;
}

/**
 * Quantos trechos no total e por seguradora. Com várias seguradoras, TODAS entram, cada uma com pelo
 * menos MIN_PER_INSURER trechos (ou 2, se forem muitas), até MAX_CHUNKS_ALL_INSURERS no total.
 */
export function chunkBudget(insurerCount: number, maxChunks: number, split: boolean) {
  if (!split) return { limit: maxChunks, perInsurer: maxChunks, tight: false };
  const limit = Math.min(MAX_CHUNKS_ALL_INSURERS, Math.max(maxChunks, insurerCount * MIN_PER_INSURER));
  const perInsurer = Math.max(2, Math.floor(limit / insurerCount));
  return { limit, perInsurer, tight: insurerCount * perInsurer > limit };
}

export async function hybridSearch({ question, filters, extraTerms = [], maxChunks = 18 }: SearchOptions): Promise<SearchResult> {
  const warnings: string[] = [];
  const glossary = await glossaryExpansion(question);
  const expansionTerms = [...new Set([...glossary, ...extraTerms].map((t) => t.trim()).filter(Boolean))];

  let vector: number[] | null = null;
  try {
    vector = await embedQuery([question, ...expansionTerms.slice(0, 8)].join(" "));
  } catch (error) {
    console.error("[busca] modelo de significado indisponível", error);
    warnings.push("A busca por significado está indisponível; foi usada apenas a busca por palavras.");
  }

  const scope = await insurersWithDocuments(filters);
  let insurersWithoutVersionOnDate: string[] = [];
  if (filters.referenceDate) {
    const coverage = await dateCoverage(filters, scope.map((s) => s.id));
    insurersWithoutVersionOnDate = coverage.missing;
    if (coverage.undated) {
      warnings.push(`${coverage.undated} versão(ões) aprovada(s) deste ramo não têm data de início de vigência e não puderam ser consideradas na pesquisa por data. Peça ao gestor documental para preencher as datas.`);
    }
  }
  const requested = filters.insurerIds;
  const missing = requested.filter((id) => !scope.some((s) => s.id === id));
  const missingNames = missing.length
    ? (await getDb().select({ name: insurers.name }).from(insurers).where(inArray(insurers.id, missing))).map((r) => r.name)
    : [];

  // Comparação (ou "todas as seguradoras"): busca separada em CADA seguradora, com cota mínima,
  // para nenhuma ficar de fora nem ser dada como "não localizada" por falta de espaço.
  const splitByInsurer = scope.length > 1 && filters.mode !== "uma" && filters.mode !== "clausula";
  const groups: Array<string | null> = splitByInsurer ? scope.map((s) => s.id) : [null];
  const { limit, perInsurer: perGroup, tight } = chunkBudget(groups.length, maxChunks, splitByInsurer);
  if (tight) {
    warnings.push(`Há ${scope.length} seguradoras com documentos neste ramo; algumas tiveram poucos trechos analisados. Para uma resposta mais completa, selecione as seguradoras de interesse.`);
  }

  const selected: Array<{ id: string; score: number }> = [];
  for (const group of groups) {
    const lists = await rankedIds(filters, group, question, expansionTerms, vector);
    const fused = [...reciprocalRankFusion(lists).entries()].sort((a, b) => b[1] - a[1]);
    selected.push(...fused.slice(0, perGroup * 2).map(([id, score]) => ({ id, score })));
  }

  const loaded = await loadChunks([...new Set(selected.map((s) => s.id))]);
  const scoreOf = new Map(selected.map((s) => [s.id, s.score]));
  const ranked = loaded
    .map((c) => ({ ...c, score: (scoreOf.get(c.id) ?? 0) + (c.validityStatus === "vigente" ? 0.002 : 0) }))
    .sort((a, b) => b.score - a.score);

  // Limites: por grupo (seguradora) e no máximo 6 trechos da mesma versão, para variar as fontes.
  const perVersion = new Map<string, number>();
  const perInsurer = new Map<string, number>();
  const chunks: RetrievedChunk[] = [];
  for (const c of ranked) {
    if (chunks.length >= limit) break;
    if ((perVersion.get(c.versionId) ?? 0) >= 6) continue;
    if (splitByInsurer && (perInsurer.get(c.insurerId) ?? 0) >= perGroup) continue;
    chunks.push(c);
    perVersion.set(c.versionId, (perVersion.get(c.versionId) ?? 0) + 1);
    perInsurer.set(c.insurerId, (perInsurer.get(c.insurerId) ?? 0) + 1);
  }

  return {
    chunks,
    insurersInScope: scope.map((s) => ({ id: s.id, name: s.name, chunks: perInsurer.get(s.id) ?? 0 })),
    insurersWithoutDocuments: missingNames,
    insurersWithoutVersionOnDate,
    expansionTerms,
    warnings,
  };
}

/**
 * "Impressão digital" da biblioteca no escopo da consulta: muda quando uma versão é aprovada, rejeitada,
 * vira histórico ou tem a vigência alterada. Uma resposta antiga só é reaproveitada com a mesma impressão.
 */
export async function scopeFingerprint(filters: ConsultFilters): Promise<string> {
  const [row] = (
    await getDb().execute<{ fp: string | null }>(sql`
      select md5(coalesce(string_agg(dv.id::text || ':' || dv.validity_status || ':' || coalesce(dv.valid_from::text, '') || ':' ||
        coalesce(dv.valid_until::text, '') || ':' || coalesce(dv.approved_at::text, ''), ',' order by dv.id), '')) as fp
      from document_versions dv join documents d on d.id = dv.document_id
      where ${baseFilters(filters, null)}`)
  ).rows;
  return row?.fp ?? "";
}
