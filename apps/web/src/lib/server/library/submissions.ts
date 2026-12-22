import "server-only";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, documentVersions, getDb, insuranceLines, users } from "@paluama/db";
import { documentFor, lineFromFileName } from "@paluama/core/page-watch";
import { enqueueProcessing } from "@paluama/core/queue";
import { saveOriginal, sha256 } from "@paluama/core/storage";
import { writeAudit } from "../audit";
import { sendEmail } from "../email";
import { env } from "../env";
import { insurerByName } from "./catalog";
import { assertCan, LibraryError, optionalText, parseOrThrow, type LibraryActor } from "./common";
import { assertNotDuplicate, validatePdfUpload, type UploadedFile } from "./documents";

/**
 * Qualquer funcionário pode anexar um PDF (ex.: a seguradora mandou por e-mail e o site não tem).
 * Depois de lido, o PDF vale na consulta sozinho, MAS só se o nome da seguradora informada aparecer no
 * texto (trava contra ligar o PDF da seguradora Y à seguradora X; finalizePreApproval no núcleo).
 * O ramo pode vir em branco: é identificado pelo nome do arquivo.
 */

const submitSchema = z.object({
  lineId: z.union([z.uuid("Escolha o ramo."), z.literal("")]).optional(),
  productName: optionalText(80, "Produto"),
  notes: optionalText(500, "Observação"),
});

/** Limite por pessoa, para evitar envio em massa por engano. */
export const SUBMISSIONS_PER_DAY = 20;

export async function submitPdf(input: z.input<typeof submitSchema> & { insurerName?: unknown }, file: UploadedFile, actor: LibraryActor) {
  assertCan(actor, "documents.submit");
  const data = parseOrThrow(submitSchema, input);
  validatePdfUpload(file);
  const db = getDb();
  const lineId = data.lineId || (await lineFromFileName(file.name));
  if (!lineId) throw new LibraryError("Não consegui identificar o ramo pelo nome do arquivo. Escolha o ramo.");
  const line = await db.query.insuranceLines.findFirst({ where: eq(insuranceLines.id, lineId) });
  if (!line?.active) throw new LibraryError("Ramo não encontrado.");
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, "document.submit"), eq(auditLogs.actorUserId, actor.id), gt(auditLogs.createdAt, new Date(Date.now() - 24 * 3600 * 1000))));
  if (n >= SUBMISSIONS_PER_DAY) throw new LibraryError(`Limite de ${SUBMISSIONS_PER_DAY} envios por dia atingido. Fale com o coordenador.`);

  const hash = sha256(file.bytes);
  await assertNotDuplicate(hash);
  // Seguradora pelo nome público; se ainda não existir, é cadastrada automaticamente.
  const insurer = await insurerByName(input.insurerName, actor);
  const doc = await documentFor(insurer.id, line.id, data.productName || line.name, actor.id);
  const storageKey = await saveOriginal(file.bytes, hash);
  const label = file.name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim().slice(0, 60) || "Enviado por funcionário";
  const [v] = await db
    .insert(documentVersions)
    .values({
      documentId: doc.id,
      versionLabel: label,
      sourceType: "upload",
      originalFilename: file.name.slice(0, 300),
      sha256: hash,
      fileSize: file.bytes.length,
      storageKey,
      uploadedBy: actor.id,
      notes: data.notes ?? null,
    })
    .returning({ id: documentVersions.id });
  await enqueueProcessing(v.id);
  await writeAudit({
    action: "document.submit",
    actorUserId: actor.id,
    targetType: "document_version",
    targetId: v.id,
    ipAddress: actor.ipAddress,
    details: { documentId: doc.id, file: file.name, size: file.bytes.length },
  });
  await notifyCoordinators({ versionId: v.id, insurer: insurer.name, line: line.name, document: doc.title, file: file.name, actorId: actor.id }).catch((error) =>
    console.error("[biblioteca] aviso de PDF anexado falhou", error),
  );
  return { versionId: v.id, documentTitle: doc.title };
}

async function notifyCoordinators(p: { versionId: string; insurer: string; line: string; document: string; file: string; actorId: string }) {
  const db = getDb();
  const [sender, team] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, p.actorId) }),
    db.select({ email: users.email }).from(users).where(and(eq(users.status, "ativo"), inArray(users.role, ["administrador", "gestor_documental"]))),
  ]);
  const link = `${env().APP_URL.replace(/\/$/, "")}/biblioteca/versoes/${p.versionId}`;
  const text = `${sender?.name ?? "Um funcionário"} anexou um PDF para a biblioteca.\n\nSeguradora: ${p.insurer}\nRamo: ${p.line}\nDocumento: ${p.document}\nArquivo: ${p.file}\n\nDepois de lido, ele passa a valer na consulta (se o nome da seguradora aparecer no texto). Se não servir, use "Remover da consulta": ${link}`;
  const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const html = text
    .split("\n")
    .map((l) => (l ? `<p style="margin:0 0 6px">${esc(l)}</p>` : "<br>"))
    .join("")
    .replace(esc(link), `<a href="${esc(link)}">${esc(link)}</a>`);
  for (const member of team) {
    if (member.email === sender?.email) continue;
    await sendEmail({ to: member.email, subject: `PDF anexado — ${p.insurer} · ${p.line}`, text, html });
  }
}
