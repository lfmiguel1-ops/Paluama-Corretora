import { readFile } from "node:fs/promises";
import path from "node:path";
import { processVersion } from "@paluama/core/processing";
import { embedMissingChunks } from "@paluama/core/embeddings";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import { approveVersion, createDocumentWithFile } from "@/lib/server/library/documents";
import type { Actor } from "@/lib/server/users";

export const fixturesDir = path.resolve(import.meta.dirname, "../../../packages/core/tests/fixtures");

export async function fixtureFile(name: string) {
  return { name, bytes: new Uint8Array(await readFile(path.join(fixturesDir, name))) };
}

/**
 * Biblioteca de teste: duas seguradoras no ramo Empresarial, cada uma com um documento
 * processado, indexado e aprovado (conteúdo fictício dos PDFs de teste).
 */
export async function seedLibrary(admin: Actor) {
  const lineId = await saveLine({ name: "Empresarial" }, admin);
  const otherLineId = await saveLine({ name: "Residencial" }, admin);
  const alfa = await saveInsurer({ name: "Seguradora Alfa" }, admin);
  const beta = await saveInsurer({ name: "Seguradora Beta" }, admin);
  const gama = await saveInsurer({ name: "Seguradora Gama" }, admin);
  const docs: Record<string, string> = {};
  for (const [insurerId, file, key] of [
    [alfa, "digital.pdf", "alfa"],
    [beta, "digitalizado.pdf", "beta"],
  ] as const) {
    const { versionId } = await createDocumentWithFile(
      { insurerId, lineId, documentType: "condicoes_gerais", title: `Condições Gerais ${key}` },
      { versionLabel: "1.0" },
      await fixtureFile(file),
      admin,
    );
    await processVersion(versionId);
    await embedMissingChunks(versionId);
    await approveVersion(versionId, { validityStatus: "vigente" }, admin);
    docs[key] = versionId;
  }
  return { lineId, otherLineId, insurers: { alfa, beta, gama }, versions: docs };
}
