import "server-only";
import { dayBefore } from "@/lib/shared/validity-date";
import { and, asc, count, desc, eq, inArray, ne, sql, isNull, or, lt } from "drizzle-orm";
import { z } from "zod";
import {
  DOCUMENT_TYPES,
  documentApprovals,
  documentChunks,
  documentPages,
  documentProducts,
  documents,
  documentSources,
  documentVersions,
  getDb,
  insuranceLines,
  insuranceModalities,
  insuranceProducts,
  insurers,
  users,
  type ValidityStatus,
} from "@paluama/db";
import { enqueueProcessing } from "@paluama/core/queue";
import { saveOriginal, sha256 } from "@paluama/core/storage";
import { can } from "@/lib/shared/permissions";
import { writeAudit } from "../audit";
import {
  assertCan,
  LibraryError,
  optionalDate,
  optionalText,
  optionalUuid,
  parseOrThrow,
  type LibraryActor,
} from "./common";

/** Tamanho máximo de upload, em MB (ajustável por MAX_UPLOAD_MB). */
export function maxUploadMb(): number {
  return Number(process.env.MAX_UPLOAD_MB ?? 100);
}

export interface UploadedFile {
  name: string;
  bytes: Uint8Array;
}

/** Validação rápida no envio; a validação profunda (qpdf, senha, scripts) é feita pelo worker. */
export function validatePdfUpload(file: UploadedFile): void {
  if (file.bytes.length === 0) throw new LibraryError("O arquivo está vazio.");
  if (file.bytes.length > maxUploadMb() * 1024 * 1024) {
    throw new LibraryError(`O arquivo passa do limite de ${maxUploadMb()} MB.`);
  }
  if (!/\.pdf$/i.test(file.name)) throw new LibraryError("Envie um arquivo com extensão .pdf.");
  // Formato real: todo PDF começa com "%PDF-" (nos primeiros bytes).
  const head = Buffer.from(file.bytes.subarray(0, 1024)).toString("latin1");
  if (!head.includes("%PDF-")) {
    throw new LibraryError("O arquivo não é um PDF válido (o conteúdo não corresponde ao formato PDF).");
  }
}

const versionSchema = z.object({
  versionLabel: z.string().trim().min(1, "Informe a versão (ex.: 1.0 ou 03/2025).").max(60, "Versão muito longa."),
  publishedAt: optionalDate,
  validFrom: optionalDate,
  validUntil: optionalDate,
  sourceUrl: optionalText(1000, "URL de origem").refine(
    (v) => v === null || /^https?:\/\/\S+$/i.test(v),
    "A URL de origem deve começar com http:// ou https://",
  ),
  notes: optionalText(2000, "Observações"),
});
export type VersionInput = z.input<typeof versionSchema>;

const documentSchema = z.object({
  insurerId: z.uuid("Selecione a seguradora."),
  lineId: z.uuid("Selecione o ramo."),
  modalityId: optionalUuid,
  documentType: z.enum(DOCUMENT_TYPES, { error: "Selecione o tipo de documento." }),
  title: z.string().trim().min(3, "Informe o nome do documento.").max(300, "Nome muito longo."),
  code: optionalText(120, "Código"),
  notes: optionalText(2000, "Observações"),
  productIds: z.array(z.uuid()).max(100).default([]),
});
export type DocumentInput = z.input<typeof documentSchema>;

function checkDates(v: { validFrom: string | null; validUntil: string | null }) {
  if (v.validFrom && v.validUntil && v.validFrom > v.validUntil) {
    throw new LibraryError("O início da vigência deve ser anterior ao fim.");
  }
}

export async function assertNotDuplicate(hash: string) {
  const [existing] = await getDb()
    .select({ versionId: documentVersions.id, label: documentVersions.versionLabel, title: documents.title, documentId: documents.id })
    .from(documentVersions)
    .innerJoin(documents, eq(documents.id, documentVersions.documentId))
    .where(eq(documentVersions.sha256, hash));
  if (existing) {
    throw new LibraryError(
      `Este arquivo já está na biblioteca: "${existing.title}", versão ${existing.label}. Nenhuma cópia nova foi criada.`,
    );
  }
}

async function validateCatalogLinks(data: z.output<typeof documentSchema>) {
  const db = getDb();
  const [insurer, line] = await Promise.all([
    db.query.insurers.findFirst({ where: eq(insurers.id, data.insurerId) }),
    db.query.insuranceLines.findFirst({ where: eq(insuranceLines.id, data.lineId) }),
  ]);
  if (!insurer) throw new LibraryError("Seguradora não encontrada.");
  if (!line) throw new LibraryError("Ramo não encontrado.");
  if (data.modalityId) {
    const modality = await db.query.insuranceModalities.findFirst({ where: eq(insuranceModalities.id, data.modalityId) });
    if (!modality || modality.lineId !== data.lineId) throw new LibraryError("A modalidade não pertence ao ramo escolhido.");
  }
  if (data.productIds.length) {
    const products = await db.select().from(insuranceProducts).where(inArray(insuranceProducts.id, data.productIds));
    if (products.length !== new Set(data.productIds).size) throw new LibraryError("Produto não encontrado.");
    if (products.some((p) => p.insurerId !== data.insurerId)) {
      throw new LibraryError("Os produtos escolhidos devem ser da mesma seguradora do documento.");
    }
  }
}

/** Origem de um arquivo capturado de endereço público (importação por URL). */
export interface UrlOrigin {
  url: string;
  finalUrl: string;
  capturedAt: Date;
}

function originFields(origin: UrlOrigin | undefined, sourceUrl: string | null) {
  return origin
    ? { sourceType: "url" as const, sourceUrl: origin.url, sourceFinalUrl: origin.finalUrl, sourceCapturedAt: origin.capturedAt }
    : { sourceType: "upload" as const, sourceUrl };
}

/** Cadastra um documento novo com o primeiro arquivo (versão) e envia para processamento. */
export async function createDocumentWithFile(
  docInput: DocumentInput,
  versionInput: VersionInput,
  file: UploadedFile,
  actor: LibraryActor,
  origin?: UrlOrigin,
) {
  assertCan(actor, "documents.manage");
  const doc = parseOrThrow(documentSchema, docInput);
  const version = parseOrThrow(versionSchema, versionInput);
  checkDates(version);
  validatePdfUpload(file);
  await validateCatalogLinks(doc);
  const hash = sha256(file.bytes);
  await assertNotDuplicate(hash);
  const storageKey = await saveOriginal(file.bytes, hash);

  const db = getDb();
  const { documentId, versionId } = await db.transaction(async (tx) => {
    const { productIds, ...docData } = doc;
    const [created] = await tx.insert(documents).values({ ...docData, createdBy: actor.id }).returning({ id: documents.id });
    if (productIds.length) {
      await tx.insert(documentProducts).values([...new Set(productIds)].map((productId) => ({ documentId: created.id, productId })));
    }
    const [v] = await tx
      .insert(documentVersions)
      .values({
        ...version,
        ...originFields(origin, version.sourceUrl),
        documentId: created.id,
        originalFilename: file.name.slice(0, 300),
        sha256: hash,
        fileSize: file.bytes.length,
        storageKey,
        uploadedBy: actor.id,
      })
      .returning({ id: documentVersions.id });
    return { documentId: created.id, versionId: v.id };
  });
  await enqueueProcessing(versionId);
  await writeAudit({
    action: "document.upload",
    actorUserId: actor.id,
    targetType: "document_version",
    targetId: versionId,
    ipAddress: actor.ipAddress,
    details: { documentId, title: doc.title, file: file.name, size: file.bytes.length, url: origin?.url },
  });
  return { documentId, versionId };
}

/** Envia uma nova versão de um documento existente. As anteriores continuam intactas. */
export async function addVersion(
  documentId: string,
  versionInput: VersionInput,
  file: UploadedFile,
  actor: LibraryActor,
  origin?: UrlOrigin,
) {
  assertCan(actor, "documents.manage");
  const version = parseOrThrow(versionSchema, versionInput);
  checkDates(version);
  validatePdfUpload(file);
  const doc = await getDb().query.documents.findFirst({ where: eq(documents.id, documentId) });
  if (!doc) throw new LibraryError("Documento não encontrado.");
  const hash = sha256(file.bytes);
  await assertNotDuplicate(hash);
  const storageKey = await saveOriginal(file.bytes, hash);
  const [v] = await getDb()
    .insert(documentVersions)
    .values({
      ...version,
      ...originFields(origin, version.sourceUrl),
      documentId,
      originalFilename: file.name.slice(0, 300),
      sha256: hash,
      fileSize: file.bytes.length,
      storageKey,
      uploadedBy: actor.id,
    })
    .returning({ id: documentVersions.id });
  await enqueueProcessing(v.id);
  await writeAudit({
    action: "document.version_upload",
    actorUserId: actor.id,
    targetType: "document_version",
    targetId: v.id,
    ipAddress: actor.ipAddress,
    details: { documentId, versionLabel: version.versionLabel, file: file.name, url: origin?.url },
  });
  return { documentId, versionId: v.id };
}

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

export interface DocumentFilters {
  insurerId?: string;
  lineId?: string;
  situation?: "pendentes" | "aprovados" | "erros" | "origem_alterada" | "removidos" | "";
  search?: string;
}

export async function listDocuments(filters: DocumentFilters = {}) {
  const db = getDb();
  const conditions = [];
  if (filters.insurerId) conditions.push(eq(documents.insurerId, filters.insurerId));
  if (filters.lineId) conditions.push(eq(documents.lineId, filters.lineId));
  if (filters.search?.trim()) {
    const term = `%${filters.search.trim().toLowerCase().replace(/[%_]/g, "")}%`;
    conditions.push(sql`(lower(${documents.title}) like ${term} or lower(coalesce(${documents.code}, '')) like ${term})`);
  }
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      code: documents.code,
      documentType: documents.documentType,
      insurerName: insurers.name,
      lineName: insuranceLines.name,
      updatedAt: documents.updatedAt,
    })
    .from(documents)
    .innerJoin(insurers, eq(insurers.id, documents.insurerId))
    .innerJoin(insuranceLines, eq(insuranceLines.id, documents.lineId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(insurers.name), asc(documents.title))
    .limit(500);
  if (rows.length === 0) return [];

  const versions = await db
    .select({
      id: documentVersions.id,
      documentId: documentVersions.documentId,
      versionLabel: documentVersions.versionLabel,
      processingStatus: documentVersions.processingStatus,
      approvalStatus: documentVersions.approvalStatus,
      validityStatus: documentVersions.validityStatus,
      qualityStatus: documentVersions.qualityStatus,
      sourceType: documentVersions.sourceType,
      sourceUrl: documentVersions.sourceUrl,
      uploaderName: users.name,
      createdAt: documentVersions.createdAt,
    })
    .from(documentVersions)
    .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
    .where(inArray(documentVersions.documentId, rows.map((r) => r.id)))
    .orderBy(desc(documentVersions.createdAt));

  const changed = new Set(
    (
      await db
        .select({ documentId: documentSources.documentId })
        .from(documentSources)
        .where(and(inArray(documentSources.documentId, rows.map((r) => r.id)), eq(documentSources.active, true), eq(documentSources.lastStatus, "alterado")))
    ).map((r) => r.documentId),
  );
  const result = rows.map((r) => {
    const own = versions.filter((v) => v.documentId === r.id);
    return { ...r, latest: own[0] ?? null, versionCount: own.length, sourceChanged: changed.has(r.id) };
  });
  return result.filter((r) => {
    const v = r.latest;
    if (!filters.situation || !v) return true;
    if (filters.situation === "pendentes") return v.approvalStatus === "aguardando_revisao" && v.processingStatus !== "erro" && v.qualityStatus !== "falha_critica";
    if (filters.situation === "aprovados") return v.approvalStatus === "aprovado";
    if (filters.situation === "erros") return v.processingStatus === "erro" || v.qualityStatus === "falha_critica";
    if (filters.situation === "removidos") return v.approvalStatus === "rejeitado";
    if (filters.situation === "origem_alterada") return r.sourceChanged;
    return true;
  });
}

export async function getDocumentDetail(documentId: string) {
  const db = getDb();
  const [doc] = await db
    .select({
      id: documents.id,
      title: documents.title,
      code: documents.code,
      notes: documents.notes,
      documentType: documents.documentType,
      insurerId: documents.insurerId,
      lineId: documents.lineId,
      insurerName: insurers.name,
      lineName: insuranceLines.name,
      modalityName: insuranceModalities.name,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .innerJoin(insurers, eq(insurers.id, documents.insurerId))
    .innerJoin(insuranceLines, eq(insuranceLines.id, documents.lineId))
    .leftJoin(insuranceModalities, eq(insuranceModalities.id, documents.modalityId))
    .where(eq(documents.id, documentId));
  if (!doc) return null;
  const [products, versions] = await Promise.all([
    db
      .select({ id: insuranceProducts.id, name: insuranceProducts.name })
      .from(documentProducts)
      .innerJoin(insuranceProducts, eq(insuranceProducts.id, documentProducts.productId))
      .where(eq(documentProducts.documentId, documentId)),
    db
      .select({
        id: documentVersions.id,
        versionLabel: documentVersions.versionLabel,
        originalFilename: documentVersions.originalFilename,
        pageCount: documentVersions.pageCount,
        fileSize: documentVersions.fileSize,
        publishedAt: documentVersions.publishedAt,
        validFrom: documentVersions.validFrom,
        validUntil: documentVersions.validUntil,
        processingStatus: documentVersions.processingStatus,
        processingError: documentVersions.processingError,
        approvalStatus: documentVersions.approvalStatus,
        validityStatus: documentVersions.validityStatus,
        qualityStatus: documentVersions.qualityStatus,
        createdAt: documentVersions.createdAt,
        uploadedByName: users.name,
      })
      .from(documentVersions)
      .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.createdAt)),
  ]);
  return { ...doc, products, versions };
}

export async function getVersionForReview(versionId: string) {
  const db = getDb();
  const version = await db.query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
  if (!version) return null;
  const doc = await getDocumentDetail(version.documentId);
  const [pages, chunkCount, approvals] = await Promise.all([
    db.select().from(documentPages).where(eq(documentPages.versionId, versionId)).orderBy(asc(documentPages.pageNumber)),
    db.select({ n: count() }).from(documentChunks).where(eq(documentChunks.versionId, versionId)),
    db
      .select({
        decision: documentApprovals.decision,
        comment: documentApprovals.comment,
        decidedAt: documentApprovals.decidedAt,
        decidedByName: users.name,
      })
      .from(documentApprovals)
      .leftJoin(users, eq(users.id, documentApprovals.decidedBy))
      .where(eq(documentApprovals.versionId, versionId))
      .orderBy(desc(documentApprovals.decidedAt)),
  ]);
  return { version, document: doc!, pages, chunkCount: chunkCount[0]?.n ?? 0, approvals };
}

// ---------------------------------------------------------------------------
// Revisão, aprovação e vigência
// ---------------------------------------------------------------------------

const approveSchema = z.object({
  validityStatus: z.enum(["vigente", "nao_confirmada", "historico"], { error: "Informe a situação de vigência." }),
  publishedAt: optionalDate,
  validFrom: optionalDate,
  validUntil: optionalDate,
  /** Marcar as outras versões vigentes deste documento como "histórico". Nunca automático. */
  markPreviousHistorical: z.boolean().default(false),
  comment: optionalText(2000, "Comentário"),
});
export type ApproveInput = z.input<typeof approveSchema>;

async function loadVersion(versionId: string) {
  const version = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
  if (!version) throw new LibraryError("Versão não encontrada.");
  return version;
}

export async function approveVersion(versionId: string, input: ApproveInput, actor: LibraryActor) {
  assertCan(actor, "documents.approve");
  const data = parseOrThrow(approveSchema, input);
  checkDates(data);
  const version = await loadVersion(versionId);
  // Confere também a combinação com as datas já salvas (ex.: só o fim informado agora, início salvo antes).
  checkDates({ validFrom: data.validFrom ?? version.validFrom, validUntil: data.validUntil ?? version.validUntil });
  if (version.processingStatus !== "processado") {
    throw new LibraryError("Só é possível aprovar depois que o processamento terminar sem erros.");
  }
  if (version.qualityStatus === "falha_critica") {
    throw new LibraryError("Documento com falha crítica de extração não pode ser aprovado. Reprocesse ou envie um arquivo melhor.");
  }
  if (version.approvalStatus === "aprovado") throw new LibraryError("Esta versão já está aprovada.");

  const db = getDb();
  const markedHistorical = await db.transaction(async (tx) => {
    await tx
      .update(documentVersions)
      .set({
        approvalStatus: "aprovado",
        approvedBy: actor.id,
        approvedAt: new Date(),
        validityStatus: data.validityStatus,
        publishedAt: data.publishedAt ?? version.publishedAt,
        validFrom: data.validFrom ?? version.validFrom,
        validUntil: data.validUntil ?? version.validUntil,
      })
      .where(eq(documentVersions.id, versionId));
    await tx.insert(documentApprovals).values({ versionId, decision: "aprovado", comment: data.comment, decidedBy: actor.id });

    let marked: string[] = [];
    if (data.markPreviousHistorical && data.validityStatus === "vigente") {
      // A vigência das versões substituídas termina no dia anterior ao início desta (se ainda não tiver fim
      // e tiver começado antes), para que a pesquisa pela data da contratação escolha a versão certa.
      const newFrom = data.validFrom ?? version.validFrom;
      if (newFrom) {
        await tx
          .update(documentVersions)
          .set({ validUntil: dayBefore(newFrom) })
          .where(
            and(
              eq(documentVersions.documentId, version.documentId),
              ne(documentVersions.id, versionId),
              eq(documentVersions.validityStatus, "vigente"),
              isNull(documentVersions.validUntil),
              or(isNull(documentVersions.validFrom), lt(documentVersions.validFrom, newFrom)),
            ),
          );
      }
      marked = (
        await tx
          .update(documentVersions)
          .set({ validityStatus: "historico" })
          .where(
            and(
              eq(documentVersions.documentId, version.documentId),
              ne(documentVersions.id, versionId),
              eq(documentVersions.validityStatus, "vigente"),
            ),
          )
          .returning({ id: documentVersions.id })
      ).map((r) => r.id);
      if (marked.length) {
        await tx.insert(documentApprovals).values(
          marked.map((id) => ({
            versionId: id,
            decision: "historico" as const,
            comment: "Substituída por versão mais recente aprovada.",
            decidedBy: actor.id,
          })),
        );
      }
    }
    return marked;
  });
  await writeAudit({
    action: "document.approve",
    actorUserId: actor.id,
    targetType: "document_version",
    targetId: versionId,
    ipAddress: actor.ipAddress,
    details: { validityStatus: data.validityStatus, markedHistorical: markedHistorical.length },
  });
  return { markedHistorical: markedHistorical.length };
}

export async function rejectVersion(versionId: string, comment: string, actor: LibraryActor) {
  assertCan(actor, "documents.approve");
  const reason = comment.trim() || "Removido da consulta.";
  const version = await loadVersion(versionId);
  if (version.processingStatus === "em_processamento") throw new LibraryError("Aguarde o fim do processamento.");
  await getDb().transaction(async (tx) => {
    await tx
      .update(documentVersions)
      .set({ approvalStatus: "rejeitado", approvedAt: null, approvedBy: null })
      .where(eq(documentVersions.id, versionId));
    await tx.insert(documentApprovals).values({ versionId, decision: "rejeitado", comment: reason.slice(0, 2000), decidedBy: actor.id });
  });
  await writeAudit({ action: "document.reject", actorUserId: actor.id, targetType: "document_version", targetId: versionId, ipAddress: actor.ipAddress });
}

export async function requestReprocess(versionId: string, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const version = await loadVersion(versionId);
  if (version.processingStatus === "em_processamento" || version.processingStatus === "recebido") {
    throw new LibraryError("Esta versão já está na fila de processamento.");
  }
  await getDb().transaction(async (tx) => {
    // Sai da consulta até ser revisada de novo.
    await tx
      .update(documentVersions)
      .set({ processingStatus: "recebido", processingError: null, approvalStatus: "aguardando_revisao", approvedAt: null, approvedBy: null })
      .where(eq(documentVersions.id, versionId));
    await tx.insert(documentApprovals).values({ versionId, decision: "reprocessar", decidedBy: actor.id });
  });
  await enqueueProcessing(versionId);
  await writeAudit({ action: "document.reprocess", actorUserId: actor.id, targetType: "document_version", targetId: versionId, ipAddress: actor.ipAddress });
}

const validitySchema = z.object({
  validityStatus: z.enum(["vigente", "nao_confirmada", "historico"]),
  validFrom: optionalDate,
  validUntil: optionalDate,
  comment: optionalText(2000, "Comentário"),
});

/** Altera a vigência de uma versão já aprovada (ex.: passou a histórico). */
export async function updateValidity(versionId: string, input: z.input<typeof validitySchema>, actor: LibraryActor) {
  assertCan(actor, "documents.approve");
  const data = parseOrThrow(validitySchema, input);
  checkDates(data);
  const version = await loadVersion(versionId);
  if (version.approvalStatus !== "aprovado") throw new LibraryError("A vigência é definida na aprovação desta versão.");
  await getDb().transaction(async (tx) => {
    await tx
      .update(documentVersions)
      .set({ validityStatus: data.validityStatus as ValidityStatus, validFrom: data.validFrom, validUntil: data.validUntil })
      .where(eq(documentVersions.id, versionId));
    await tx.insert(documentApprovals).values({ versionId, decision: "vigencia", comment: data.comment, decidedBy: actor.id });
  });
  await writeAudit({
    action: "document.validity",
    actorUserId: actor.id,
    targetType: "document_version",
    targetId: versionId,
    ipAddress: actor.ipAddress,
    details: { from: version.validityStatus, to: data.validityStatus },
  });
}

/**
 * Quem pode abrir o PDF: funcionários só versões aprovadas; gestores/administradores qualquer versão
 * JÁ VERIFICADA pelo worker (qpdf: integridade, senha, conteúdo ativo). Enquanto a verificação não
 * termina, ou se ela falhou, o arquivo fica em quarentena: não é entregue a ninguém.
 */
export async function versionForDownload(
  versionId: string,
  role: string,
): Promise<{ version: typeof documentVersions.$inferSelect } | { blocked: string } | null> {
  const version = await getDb().query.documentVersions.findFirst({ where: eq(documentVersions.id, versionId) });
  if (!version) return null;
  if (can(role, "documents.manage")) {
    if (version.processingStatus === "processado") return { version };
    return {
      blocked:
        version.processingStatus === "erro"
          ? "Por segurança, este arquivo não é aberto: ele não passou na verificação automática. Veja o motivo na página da versão."
          : "Por segurança, o arquivo só pode ser aberto depois da verificação automática. Aguarde o processamento terminar.",
    };
  }
  if (can(role, "search.use") && version.approvalStatus === "aprovado" && version.processingStatus === "processado") return { version };
  return null;
}
