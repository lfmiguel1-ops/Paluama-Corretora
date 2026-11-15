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
    const file = await readFile(f);
    if (documentId) {
      versionId = (await addVersion(documentId, versionFields(f), file, a)).versionId;
    } else {
      versionId = (
        await createDocumentWithFile(
          {
            insurerId: text(f, "insurerId"),
            lineId: text(f, "lineId"),
            modalityId: optional(f, "modalityId"),
            documentType: text(f, "documentType") as never,
            title: text(f, "title"),
            code: optional(f, "code"),
            notes: optional(f, "notes"),
            productIds: f.getAll("productIds").map(String).filter(Boolean),
          },
          versionFields(f),
          file,
          a,
        )
      ).versionId;
    }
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
