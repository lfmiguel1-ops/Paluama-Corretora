import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, insuranceLines, insuranceModalities, insuranceProducts, insurers } from "@paluama/db";
import { reclassifyListedLinks } from "@paluama/core/page-watch";
import { writeAudit } from "../audit";
import {
  assertCan,
  isUniqueViolation,
  LibraryError,
  optionalText,
  optionalUuid,
  parseOrThrow,
  type LibraryActor,
} from "./common";

const name = (label: string) =>
  z.string().trim().min(2, `Informe o nome ${label}.`).max(200, "Nome muito longo.");

/** Nome comparável: sem acentos, minúsculo, espaços únicos ("Porto  Seguro" = "porto seguro"). */
export function comparableName(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Quantas letras é preciso trocar, incluir ou tirar para ir de um texto ao outro. */
function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Nome já cadastrado que é igual ou quase igual (acentos, maiúsculas, espaços ou erro de digitação de
 * até 2 letras em nomes com 6 ou mais letras). Evita "Residencial" e "Residêncial" como dois ramos.
 */
function similarName<T extends { id: string; name: string }>(wanted: string, existing: T[], ignoreId?: string): T | undefined {
  const w = comparableName(wanted);
  const others = existing.filter((e) => e.id !== ignoreId);
  return (
    others.find((e) => comparableName(e.name) === w) ??
    others.find((e) => {
      const n = comparableName(e.name);
      return Math.min(n.length, w.length) >= 6 && editDistance(n, w) <= 2;
    })
  );
}

async function audit(actor: LibraryActor, action: "catalog.create" | "catalog.update", targetType: string, targetId: string, details: Record<string, unknown>) {
  await writeAudit({ action, actorUserId: actor.id, targetType, targetId, ipAddress: actor.ipAddress, details });
}

// ---------------------------------------------------------------------------
// Seguradoras
// ---------------------------------------------------------------------------

const insurerSchema = z.object({
  name: name("da seguradora"),
  legalName: optionalText(200, "Razão social"),
  susepCode: optionalText(20, "Código SUSEP"),
  website: optionalText(300, "Site").refine(
    (v) => v === null || /^https?:\/\/\S+$/i.test(v),
    "O site deve começar com http:// ou https://",
  ),
  notes: optionalText(2000, "Observações"),
  active: z.boolean().default(true),
});
export type InsurerInput = z.input<typeof insurerSchema>;

export async function listInsurers() {
  return getDb().select().from(insurers).orderBy(asc(insurers.name));
}

export async function saveInsurer(input: InsurerInput, actor: LibraryActor, id?: string) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(insurerSchema, input);
  const twinInsurer = similarName(data.name, await getDb().select({ id: insurers.id, name: insurers.name }).from(insurers), id);
  if (twinInsurer) throw new LibraryError(`Já existe a seguradora "${twinInsurer.name}". Use essa (ou corrija o nome dela no Catálogo).`);
  try {
    if (id) {
      const [row] = await getDb().update(insurers).set(data).where(eq(insurers.id, id)).returning({ id: insurers.id });
      if (!row) throw new LibraryError("Seguradora não encontrada.");
      await audit(actor, "catalog.update", "insurer", id, { name: data.name, active: data.active });
      return id;
    }
    const [row] = await getDb().insert(insurers).values(data).returning({ id: insurers.id });
    await audit(actor, "catalog.create", "insurer", row.id, { name: data.name });
    return row.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new LibraryError(`Já existe uma seguradora chamada "${data.name}".`);
    throw error;
  }
}

/**
 * Seguradora pelo nome público. Se ainda não existir, é cadastrada na hora (só com o nome; razão social
 * e demais dados são opcionais e podem ser completados depois no Catálogo).
 */
export async function insurerByName(rawName: unknown, actor: LibraryActor) {
  const nameText = typeof rawName === "string" ? rawName.replace(/\s+/g, " ").trim() : "";
  if (nameText.length < 2) throw new LibraryError("Informe o nome da seguradora.");
  if (nameText.length > 120) throw new LibraryError("Nome da seguradora muito longo.");
  const db = getDb();
  const wanted = comparableName(nameText);
  const all = await db.select({ id: insurers.id, name: insurers.name, active: insurers.active }).from(insurers);
  const found = all.find((i) => comparableName(i.name) === wanted);
  const near = found ? undefined : similarName(nameText, all);
  if (near) throw new LibraryError(`Já existe a seguradora "${near.name}". Escolha esse nome na lista.`);
  if (found) {
    if (!found.active) throw new LibraryError(`A seguradora "${found.name}" está desativada no Catálogo.`);
    return { id: found.id, name: found.name, created: false };
  }
  try {
    const [row] = await db.insert(insurers).values({ name: nameText }).returning({ id: insurers.id });
    await audit(actor, "catalog.create", "insurer", row.id, { name: nameText, automatico: true });
    return { id: row.id, name: nameText, created: true };
  } catch (error) {
    // Cadastrada ao mesmo tempo por outra pessoa: usa a existente.
    if (!isUniqueViolation(error)) throw error;
    const again = await db.query.insurers.findFirst({ where: sql`lower(${insurers.name}) = lower(${nameText})` });
    if (!again) throw error;
    return { id: again.id, name: again.name, created: false };
  }
}

// ---------------------------------------------------------------------------
// Ramos e modalidades
// ---------------------------------------------------------------------------

const lineSchema = z.object({
  name: name("do ramo"),
  description: optionalText(1000, "Descrição"),
  /** Palavras que identificam o ramo no nome dos PDFs (separadas por vírgula na tela). */
  keywords: z
    .array(z.string().trim().toLowerCase().max(40, "Palavra-chave muito longa."))
    .max(30, "No máximo 30 palavras-chave.")
    .default([])
    .transform((list) => [...new Set(list.filter((k) => k.length >= 3))]),
  active: z.boolean().default(true),
});
export type LineInput = z.input<typeof lineSchema>;

export async function listLinesWithModalities() {
  const db = getDb();
  const lines = await db.select().from(insuranceLines).orderBy(asc(insuranceLines.name));
  const modalities = await db.select().from(insuranceModalities).orderBy(asc(insuranceModalities.name));
  return lines.map((l) => ({ ...l, modalities: modalities.filter((m) => m.lineId === l.id) }));
}

export async function saveLine(input: LineInput, actor: LibraryActor, id?: string) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(lineSchema, input);
  const existing = await getDb().select({ id: insuranceLines.id, name: insuranceLines.name }).from(insuranceLines);
  const twin = similarName(data.name, existing, id);
  if (twin) throw new LibraryError(`Já existe o ramo "${twin.name}". Use esse (ou corrija o nome dele no Catálogo).`);
  try {
    if (id) {
      const [row] = await getDb().update(insuranceLines).set(data).where(eq(insuranceLines.id, id)).returning({ id: insuranceLines.id });
      if (!row) throw new LibraryError("Ramo não encontrado.");
      await audit(actor, "catalog.update", "insurance_line", id, { name: data.name, active: data.active });
      await reclassifyListedLinks();
      return id;
    }
    const [row] = await getDb().insert(insuranceLines).values(data).returning({ id: insuranceLines.id });
    await audit(actor, "catalog.create", "insurance_line", row.id, { name: data.name });
    // PDFs já listados nas páginas das seguradoras e ainda sem ramo recebem o ramo novo na hora.
    await reclassifyListedLinks();
    return row.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new LibraryError(`Já existe um ramo chamado "${data.name}".`);
    throw error;
  }
}

const modalitySchema = z.object({
  lineId: z.uuid("Selecione o ramo."),
  name: name("da modalidade"),
  active: z.boolean().default(true),
});

export async function saveModality(input: z.input<typeof modalitySchema>, actor: LibraryActor, id?: string) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(modalitySchema, input);
  try {
    if (id) {
      await getDb().update(insuranceModalities).set({ name: data.name, active: data.active }).where(eq(insuranceModalities.id, id));
      await audit(actor, "catalog.update", "insurance_modality", id, { name: data.name, active: data.active });
      return id;
    }
    const [row] = await getDb().insert(insuranceModalities).values(data).returning({ id: insuranceModalities.id });
    await audit(actor, "catalog.create", "insurance_modality", row.id, { name: data.name });
    return row.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new LibraryError(`Este ramo já tem a modalidade "${data.name}".`);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

const productSchema = z.object({
  insurerId: z.uuid("Selecione a seguradora."),
  lineId: z.uuid("Selecione o ramo."),
  modalityId: optionalUuid,
  name: name("do produto"),
  code: optionalText(60, "Código"),
  notes: optionalText(2000, "Observações"),
  active: z.boolean().default(true),
});
export type ProductInput = z.input<typeof productSchema>;

export async function listProducts() {
  return getDb()
    .select({
      id: insuranceProducts.id,
      name: insuranceProducts.name,
      code: insuranceProducts.code,
      active: insuranceProducts.active,
      notes: insuranceProducts.notes,
      insurerId: insuranceProducts.insurerId,
      lineId: insuranceProducts.lineId,
      modalityId: insuranceProducts.modalityId,
      insurerName: insurers.name,
      lineName: insuranceLines.name,
      modalityName: insuranceModalities.name,
    })
    .from(insuranceProducts)
    .innerJoin(insurers, eq(insurers.id, insuranceProducts.insurerId))
    .innerJoin(insuranceLines, eq(insuranceLines.id, insuranceProducts.lineId))
    .leftJoin(insuranceModalities, eq(insuranceModalities.id, insuranceProducts.modalityId))
    .orderBy(asc(insurers.name), asc(insuranceLines.name), asc(insuranceProducts.name));
}

export async function saveProduct(input: ProductInput, actor: LibraryActor, id?: string) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(productSchema, input);
  if (data.modalityId) {
    const modality = await getDb().query.insuranceModalities.findFirst({ where: eq(insuranceModalities.id, data.modalityId) });
    if (!modality || modality.lineId !== data.lineId) throw new LibraryError("A modalidade não pertence ao ramo escolhido.");
  }
  try {
    if (id) {
      const [row] = await getDb().update(insuranceProducts).set(data).where(eq(insuranceProducts.id, id)).returning({ id: insuranceProducts.id });
      if (!row) throw new LibraryError("Produto não encontrado.");
      await audit(actor, "catalog.update", "insurance_product", id, { name: data.name, active: data.active });
      return id;
    }
    const [row] = await getDb().insert(insuranceProducts).values(data).returning({ id: insuranceProducts.id });
    await audit(actor, "catalog.create", "insurance_product", row.id, { name: data.name });
    return row.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new LibraryError(`Esta seguradora já tem o produto "${data.name}" neste ramo.`);
    throw error;
  }
}

/** Opções para os formulários (somente itens ativos). */
export async function catalogOptions() {
  const [insurerRows, lines, products] = await Promise.all([listInsurers(), listLinesWithModalities(), listProducts()]);
  return {
    insurers: insurerRows.filter((i) => i.active).map((i) => ({ id: i.id, name: i.name })),
    lines: lines
      .filter((l) => l.active)
      .map((l) => ({ id: l.id, name: l.name, modalities: l.modalities.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name })) })),
    products: products
      .filter((p) => p.active)
      .map((p) => ({ id: p.id, name: p.name, insurerId: p.insurerId, lineId: p.lineId })),
  };
}
export type CatalogOptions = Awaited<ReturnType<typeof catalogOptions>>;
