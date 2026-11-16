"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { saveInsurer, saveLine, saveModality, saveProduct } from "@/lib/server/library/catalog";
import { LibraryError, type LibraryActor } from "@/lib/server/library/common";
import {
  addVersion,
  approveVersion,
  createDocumentWithFile,
  rejectVersion,
  requestReprocess,
  updateValidity,
} from "@/lib/server/library/documents";
import { checkSourceNow, importDocumentFromUrl, importVersionFromUrl, inspectUrl, setSourceActive, type InspectResult } from "@/lib/server/library/url-import";
import {
  addRule,
  checkSourcePageNow,
  createSourcePage,
  ignoreSourceLink,
  importSourceLink,
  removeRule,
  setSourcePageActive,
} from "@/lib/server/library/source-pages";
import { clientIpFromHeaders, userAgentFromHeaders } from "@/lib/server/request-info";
import { requirePermission } from "@/lib/server/session";
import type { Permission } from "@/lib/shared/permissions";

export interface FormState {
  error?: string;
  success?: string;
}

/** Cada ação confere a permissão de novo no servidor. */
async function actor(permission: Permission): Promise<LibraryActor> {
  const user = await requirePermission(permission);
  const h = await headers();
  return { id: user.id, role: user.role, ipAddress: clientIpFromHeaders(h), userAgent: userAgentFromHeaders(h) };
}

const text = (f: FormData, key: string) => String(f.get(key) ?? "");
const optional = (f: FormData, key: string) => text(f, key).trim() || null;
const checked = (f: FormData, key: string) => f.get(key) === "on";

async function guard(fn: () => Promise<FormState | void>): Promise<FormState> {
  try {
    return (await fn()) ?? {};
  } catch (error) {
    if (error instanceof LibraryError) return { error: error.message };
    throw error;
  }
}

// --- Catálogo ---------------------------------------------------------------

export async function saveInsurerAction(id: string | null, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await saveInsurer(
      {
        name: text(f, "name"),
        legalName: optional(f, "legalName"),
        susepCode: optional(f, "susepCode"),
        website: optional(f, "website"),
        notes: optional(f, "notes"),
        active: id ? checked(f, "active") : true,
      },
      a,
      id ?? undefined,
    );
    revalidatePath("/biblioteca/catalogo");
    return { success: id ? "Seguradora atualizada." : "Seguradora cadastrada." };
  });
}

export async function saveLineAction(id: string | null, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await saveLine({ name: text(f, "name"), description: optional(f, "description"), active: id ? checked(f, "active") : true }, a, id ?? undefined);
    revalidatePath("/biblioteca/catalogo");
    return { success: id ? "Ramo atualizado." : "Ramo cadastrado." };
  });
}

export async function saveModalityAction(id: string | null, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await saveModality({ lineId: text(f, "lineId"), name: text(f, "name"), active: id ? checked(f, "active") : true }, a, id ?? undefined);
    revalidatePath("/biblioteca/catalogo");
    return { success: id ? "Modalidade atualizada." : "Modalidade cadastrada." };
  });
}

export async function saveProductAction(id: string | null, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await saveProduct(
      {
        insurerId: text(f, "insurerId"),
        lineId: text(f, "lineId"),
        modalityId: optional(f, "modalityId"),
        name: text(f, "name"),
        code: optional(f, "code"),
        notes: optional(f, "notes"),
        active: id ? checked(f, "active") : true,
      },
      a,
      id ?? undefined,
    );
    revalidatePath("/biblioteca/catalogo");
    return { success: id ? "Produto atualizado." : "Produto cadastrado." };
  });
}

// --- Documentos ---------------------------------------------------------------

async function readFile(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) throw new LibraryError("Selecione o arquivo PDF.");
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

function versionFields(f: FormData) {
  return {
    versionLabel: text(f, "versionLabel"),
    publishedAt: optional(f, "publishedAt"),
    validFrom: optional(f, "validFrom"),
    validUntil: optional(f, "validUntil"),
    sourceUrl: optional(f, "sourceUrl"),
    notes: optional(f, "versionNotes"),
  };
}

export async function uploadAction(documentId: string | null, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  let versionId: string | null = null;
  const result = await guard(async () => {
    const fromUrl = text(f, "sourceMode") === "url";
    const url = text(f, "url").trim();
    const monitor = checked(f, "monitor");
    if (fromUrl && !url) throw new LibraryError("Informe o endereço do PDF.");
    if (documentId) {
      versionId = fromUrl
        ? (await importVersionFromUrl(documentId, versionFields(f), url, monitor, a)).versionId
        : (await addVersion(documentId, versionFields(f), await readFile(f), a)).versionId;
      return;
    }
    const doc = {
      insurerId: text(f, "insurerId"),
      lineId: text(f, "lineId"),
      modalityId: optional(f, "modalityId"),
      documentType: text(f, "documentType") as never,
      title: text(f, "title"),
      code: optional(f, "code"),
      notes: optional(f, "notes"),
      productIds: f.getAll("productIds").map(String).filter(Boolean),
    };
    versionId = fromUrl
      ? (await importDocumentFromUrl(doc, versionFields(f), url, monitor, a)).versionId
      : (await createDocumentWithFile(doc, versionFields(f), await readFile(f), a)).versionId;
  });
  if (result.error || !versionId) return result;
  revalidatePath("/biblioteca");
  redirect(`/biblioteca/versoes/${versionId}?aviso=enviado`);
}

export async function approveAction(versionId: string, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.approve");
  return guard(async () => {
    const r = await approveVersion(
      versionId,
      {
        validityStatus: text(f, "validityStatus") as never,
        publishedAt: optional(f, "publishedAt"),
        validFrom: optional(f, "validFrom"),
        validUntil: optional(f, "validUntil"),
        markPreviousHistorical: checked(f, "markPreviousHistorical"),
        comment: optional(f, "comment"),
      },
      a,
    );
    revalidatePath(`/biblioteca/versoes/${versionId}`);
    return {
      success: r.markedHistorical
        ? `Versão aprovada. ${r.markedHistorical} versão(ões) anterior(es) passaram a "Histórico".`
        : "Versão aprovada e liberada para consulta.",
    };
  });
}

export async function rejectAction(versionId: string, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.approve");
  return guard(async () => {
    await rejectVersion(versionId, text(f, "comment"), a);
    revalidatePath(`/biblioteca/versoes/${versionId}`);
    return { success: "Versão rejeitada. Ela não será usada nas consultas." };
  });
}

export async function reprocessAction(versionId: string): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await requestReprocess(versionId, a);
    revalidatePath(`/biblioteca/versoes/${versionId}`);
    return { success: "Reprocessamento solicitado." };
  });
}

export async function validityAction(versionId: string, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.approve");
  return guard(async () => {
    await updateValidity(
      versionId,
      {
        validityStatus: text(f, "validityStatus") as never,
        validFrom: optional(f, "validFrom"),
        validUntil: optional(f, "validUntil"),
        comment: optional(f, "comment"),
      },
      a,
    );
    revalidatePath(`/biblioteca/versoes/${versionId}`);
    return { success: "Vigência atualizada." };
  });
}

// --- Glossário ---------------------------------------------------------------

export async function saveGlossaryAction(id: string | null, _prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  const { saveGlossaryTerm } = await import("@/lib/server/library/glossary");
  return guard(async () => {
    await saveGlossaryTerm(
      { term: text(f, "term"), relatedTerms: text(f, "relatedTerms"), note: optional(f, "note"), active: id ? checked(f, "active") : true },
      a,
      id ?? undefined,
    );
    revalidatePath("/biblioteca/glossario");
    return { success: id ? "Termo atualizado." : "Termo incluído." };
  });
}

// --- Importação por URL --------------------------------------------------------

export async function inspectUrlAction(url: string): Promise<{ ok: true; result: InspectResult } | { ok: false; error: string }> {
  const a = await actor("documents.manage");
  try {
    return { ok: true, result: await inspectUrl(url, a) };
  } catch (error) {
    if (error instanceof LibraryError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function checkSourceAction(sourceId: string, documentId: string): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    const status = await checkSourceNow(sourceId, a);
    revalidatePath(`/biblioteca/documentos/${documentId}`);
    const messages = {
      igual: "O arquivo na origem é o mesmo que já está na biblioteca.",
      alterado: "O arquivo na origem MUDOU. Avalie enviar uma nova versão (importe pelo mesmo endereço).",
      erro: "Não foi possível verificar a origem agora. Veja o motivo abaixo.",
    };
    return status === "erro" ? { error: messages.erro } : { success: messages[status] };
  });
}

export async function toggleSourceAction(sourceId: string, documentId: string, active: boolean): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await setSourceActive(sourceId, active, a);
    revalidatePath(`/biblioteca/documentos/${documentId}`);
    return { success: active ? "Monitoramento reativado." : "Monitoramento pausado." };
  });
}

// ---------------------------------------------------------------------------
// Páginas das seguradoras acompanhadas
// ---------------------------------------------------------------------------

export async function createSourcePageAction(_: FormState, form: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  let pageId = "";
  const result = await guard(async () => {
    const created = await createSourcePage({ insurerId: text(form, "insurerId"), name: text(form, "name"), url: text(form, "url") }, a);
    pageId = created.pageId;
  });
  if (result.error) return result;
  redirect(`/biblioteca/fontes/${pageId}?aviso=criada`);
}

export async function addRuleAction(pageId: string, _: FormState, form: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await addRule(pageId, { documentId: text(form, "documentId"), linkFilter: text(form, "linkFilter") }, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    return { success: "Regra salva. PDFs novos com esse texto serão baixados como nova versão do documento." };
  });
}

export async function removeRuleAction(ruleId: string, pageId: string): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await removeRule(ruleId, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    return { success: "Regra removida." };
  });
}

export async function checkSourcePageAction(pageId: string): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    const r = await checkSourcePageNow(pageId, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    if (r.status === "erro") return { error: `Não foi possível ler a página: ${r.error}` };
    const parts = [`${r.totalLinks} PDF(s) na página.`];
    parts.push(r.imported.length ? `${r.imported.length} versão(ões) nova(s) baixada(s), aguardando revisão.` : "Nenhuma versão nova para baixar.");
    if (r.unmatched.length) parts.push(`${r.unmatched.length} PDF(s) novo(s) sem regra: veja a lista abaixo.`);
    if (r.failures.length) parts.push(`${r.failures.length} falha(s) ao baixar.`);
    return { success: parts.join(" ") };
  });
}

export async function importSourceLinkAction(linkId: string, pageId: string, _: FormState, form: FormData): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    const r = await importSourceLink(linkId, text(form, "documentId"), a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    return { success: r.duplicate ? "Este arquivo já estava na biblioteca: nada foi duplicado." : "Baixado. A nova versão está sendo processada e ficará aguardando revisão." };
  });
}

export async function ignoreSourceLinkAction(linkId: string, pageId: string): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await ignoreSourceLink(linkId, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
  });
}

export async function toggleSourcePageAction(pageId: string, active: boolean): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    await setSourcePageActive(pageId, active, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    return { success: active ? "Acompanhamento reativado." : "Acompanhamento pausado." };
  });
}
