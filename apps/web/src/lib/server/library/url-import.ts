import "server-only";
import { asc, eq } from "drizzle-orm";
import { documentSources, getDb } from "@paluama/db";
import {
  extractPdfLinks,
  filenameFromUrl,
  looksLikePdf,
  maxDownloadBytes,
  safeFetch,
  testHostsFromEnv,
  UrlRejectedError,
} from "@paluama/core/safe-fetch";
import { checkSource } from "@paluama/core/source-check";
import { writeAudit } from "../audit";
import { assertCan, LibraryError, type LibraryActor } from "./common";
import { addVersion, createDocumentWithFile, type DocumentInput, type VersionInput } from "./documents";

/**
 * Importação de documentos de endereços PÚBLICOS das seguradoras.
 * Sem credenciais, sem varredura de sites: o administrador indica o endereço e confirma o cadastro.
 */

async function download(url: string, maxBytes = maxDownloadBytes()) {
  try {
    return await safeFetch(url, { maxBytes, timeoutMs: 60_000, testAllowedHosts: testHostsFromEnv() });
  } catch (error) {
    if (error instanceof UrlRejectedError) throw new LibraryError(error.message);
    throw error;
  }
}

export type InspectResult =
  | { kind: "pdf"; url: string; finalUrl: string; size: number; filename: string }
  | { kind: "html"; url: string; finalUrl: string; links: Array<{ url: string; text: string }> };

/** Olha o endereço: se for PDF, informa; se for página, lista os links para PDF (para escolher). */
export async function inspectUrl(url: string, actor: LibraryActor): Promise<InspectResult> {
  assertCan(actor, "documents.manage");
  const result = await download(url);
  if (looksLikePdf(result.bytes)) {
    return { kind: "pdf", url, finalUrl: result.finalUrl, size: result.bytes.length, filename: filenameFromUrl(result.finalUrl) };
  }
  if (result.contentType.includes("text/html") || result.contentType.includes("application/xhtml")) {
    const links = extractPdfLinks(Buffer.from(result.bytes).toString("utf8"), result.finalUrl);
    return { kind: "html", url, finalUrl: result.finalUrl, links };
  }
  throw new LibraryError("O endereço não leva a um PDF nem a uma página com links para PDF.");
}

async function fetchPdf(url: string) {
  const result = await download(url);
  if (!looksLikePdf(result.bytes)) {
    throw new LibraryError("O endereço não leva diretamente a um PDF. Use “Procurar PDFs na página” para escolher o arquivo.");
  }
  return {
    file: { name: filenameFromUrl(result.finalUrl), bytes: result.bytes },
    origin: { url, finalUrl: result.finalUrl, capturedAt: new Date() },
  };
}

async function watch(documentId: string, url: string, actor: LibraryActor) {
  await getDb().insert(documentSources).values({ documentId, url, createdBy: actor.id }).onConflictDoNothing();
}

/** Novo documento a partir de um PDF público. Passa pelo mesmo processamento e revisão de um upload. */
export async function importDocumentFromUrl(
  docInput: DocumentInput,
  versionInput: VersionInput,
  url: string,
  monitor: boolean,
  actor: LibraryActor,
) {
  assertCan(actor, "documents.manage");
  const { file, origin } = await fetchPdf(url);
  const created = await createDocumentWithFile(docInput, versionInput, file, actor, origin);
  if (monitor) await watch(created.documentId, url, actor);
  return created;
}

/** Nova versão de um documento existente, a partir de um PDF público. */
export async function importVersionFromUrl(documentId: string, versionInput: VersionInput, url: string, monitor: boolean, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const { file, origin } = await fetchPdf(url);
  const created = await addVersion(documentId, versionInput, file, actor, origin);
  if (monitor) await watch(documentId, url, actor);
  return created;
}

export async function listSources(documentId: string) {
  return getDb().select().from(documentSources).where(eq(documentSources.documentId, documentId)).orderBy(asc(documentSources.createdAt));
}

/** Verifica agora se o arquivo na origem mudou (o worker também verifica toda semana). */
export async function checkSourceNow(sourceId: string, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  const status = await checkSource(sourceId);
  await writeAudit({ action: "document.source_check", actorUserId: actor.id, targetType: "document_source", targetId: sourceId, ipAddress: actor.ipAddress, details: { status } });
  return status;
}

export async function setSourceActive(sourceId: string, active: boolean, actor: LibraryActor) {
  assertCan(actor, "documents.manage");
  await getDb().update(documentSources).set({ active }).where(eq(documentSources.id, sourceId));
}
