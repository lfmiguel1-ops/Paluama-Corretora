/**
 * Verificação periódica dos endereços de origem dos documentos.
 * Se o arquivo publicado pela seguradora mudou, a equipe é avisada; a versão aprovada NUNCA é trocada.
 */
import { and, asc, eq } from "drizzle-orm";
import { documentSources, documentVersions, getDb } from "@paluama/db";
import { looksLikePdf, maxDownloadBytes, safeFetch, testHostsFromEnv, UrlRejectedError } from "./safe-fetch";
import { sha256 } from "./storage";

export type SourceStatus = "igual" | "alterado" | "erro";

export async function checkSource(sourceId: string): Promise<SourceStatus> {
  const db = getDb();
  const source = await db.query.documentSources.findFirst({ where: eq(documentSources.id, sourceId) });
  if (!source) throw new Error("Fonte não encontrada");
  try {
    const result = await safeFetch(source.url, { maxBytes: maxDownloadBytes(), timeoutMs: 60_000, testAllowedHosts: testHostsFromEnv() });
    if (!looksLikePdf(result.bytes)) throw new UrlRejectedError("O endereço não devolveu mais um PDF.");
    const hash = sha256(result.bytes);
    const known = await db.query.documentVersions.findFirst({
      where: and(eq(documentVersions.documentId, source.documentId), eq(documentVersions.sha256, hash)),
    });
    const status: SourceStatus = known ? "igual" : "alterado";
    await db
      .update(documentSources)
      .set({
        lastCheckedAt: new Date(),
        lastStatus: status,
        lastError: null,
        lastRemoteSha256: hash,
        // Guarda quando a mudança foi vista pela primeira vez (não reinicia a cada verificação).
        changeDetectedAt: status === "alterado" ? (source.lastRemoteSha256 === hash && source.changeDetectedAt ? source.changeDetectedAt : new Date()) : null,
      })
      .where(eq(documentSources.id, sourceId));
    return status;
  } catch (error) {
    const message = error instanceof UrlRejectedError ? error.message : "Falha ao acessar o endereço.";
    await db
      .update(documentSources)
      .set({ lastCheckedAt: new Date(), lastStatus: "erro", lastError: message })
      .where(eq(documentSources.id, sourceId));
    return "erro";
  }
}

/** Verifica todas as fontes ativas, uma de cada vez (sem sobrecarregar os sites das seguradoras). */
export async function checkAllSources(): Promise<Record<SourceStatus, number>> {
  const sources = await getDb()
    .select({ id: documentSources.id })
    .from(documentSources)
    .where(eq(documentSources.active, true))
    .orderBy(asc(documentSources.lastCheckedAt));
  const totals: Record<SourceStatus, number> = { igual: 0, alterado: 0, erro: 0 };
  for (const { id } of sources) totals[await checkSource(id)] += 1;
  return totals;
}
