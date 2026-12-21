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
  approveSourceLinks,
  checkSourcePageNow,
  createSourcePage,
  setSourcePageActive,
  toggleIgnoreSourceLink,
} from "@/lib/server/library/source-pages";
import { submitPdf } from "@/lib/server/library/submissions";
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
    const keywords = text(f, "keywords").split(/[,;\n]/);
    await saveLine({ name: text(f, "name"), description: optional(f, "description"), keywords, active: id ? checked(f, "active") : true }, a, id ?? undefined);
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

/** Qualquer funcionário anexa um PDF; ele fica aguardando o coordenador. */
export async function submitPdfAction(_prev: FormState, f: FormData): Promise<FormState> {
  const a = await actor("documents.submit");
  return guard(async () => {
    const r = await submitPdf(
      { insurerName: text(f, "insurerName"), lineId: text(f, "lineId"), productName: optional(f, "productName"), notes: optional(f, "notes") },
      await readFile(f),
      a,
    );
    return {
      success: `Recebido em "${r.documentTitle}". O sistema vai conferir e ler o arquivo; ele só passa a valer nas respostas depois que o coordenador aprovar.`,
    };
  });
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
    const created = await createSourcePage({ insurerName: text(form, "insurerName"), url: text(form, "url") }, a);
    pageId = created.pageId;
  });
  if (result.error) return result;
  redirect(`/biblioteca/fontes/${pageId}?aviso=criada`);
}

export async function checkSourcePageAction(pageId: string): Promise<FormState> {
  const a = await actor("documents.manage");
  return guard(async () => {
    const r = await checkSourcePageNow(pageId, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    if (r.status === "erro") return { error: `Não foi possível ler a página: ${r.error}` };
    const parts = [`${r.totalLinks} PDF(s) na página.`];
    parts.push(r.available.length ? `${r.available.length} PDF(s) novo(s) na lista, aguardando sua aprovação.` : "Nenhum PDF novo.");
    if (r.changed.length) parts.push(`${r.changed.length} arquivo(s) alterado(s) no mesmo endereço: nova versão aguardando revisão.`);
    if (r.failures.length) parts.push(`${r.failures.length} falha(s) ao conferir.`);
    return { success: parts.join(" ") };
  });
}

/** Lista de disponibilidade: cada PDF marcado leva o ramo e o produto escolhidos na linha. */
export async function approveSourceLinksAction(pageId: string, _: FormState, form: FormData): Promise<FormState> {
  const a = await actor("documents.approve");
  return guard(async () => {
    const ids = form.getAll("sel").map(String);
    if (text(form, "intent") === "ignorar") {
      if (!ids.length) return { error: "Marque os PDFs que quer tirar da lista." };
      for (const id of ids) await toggleIgnoreSourceLink(id, true, a);
      revalidatePath(`/biblioteca/fontes/${pageId}`);
      return { success: `${ids.length} PDF(s) tirado(s) da lista. Eles continuam em "Tirados da lista" e podem ser baixados depois.` };
    }
    if (!ids.length) return { error: "Marque pelo menos um PDF." };
    const all = ids.map((linkId) => ({ linkId, lineId: text(form, `line_${linkId}`), productName: optional(form, `product_${linkId}`) }));
    // Os marcados sem ramo não travam os demais: ficam na lista para escolher o ramo depois.
    const selections = all.filter((s) => s.lineId);
    const withoutLine = all.length - selections.length;
    if (!selections.length) return { error: "Escolha o ramo dos PDFs marcados (coluna Ramo) antes de aprovar." };
    const r = await approveSourceLinks(pageId, selections, a);
    revalidatePath(`/biblioteca/fontes/${pageId}`);
    return {
      success:
        `${r.queued} PDF(s) na fila de download. Depois de baixados e lidos, os que saírem sem ressalvas serão aprovados em seu nome; os demais ficam aguardando revisão.` +
        (withoutLine ? ` ${withoutLine} PDF(s) marcado(s) sem ramo ficaram na lista: escolha o ramo e aprove de novo.` : ""),
    };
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
