/**
 * Armazenamento privado dos PDFs, fora da área pública do site.
 *
 * Estrutura dentro de STORAGE_DIR:
 *   originais/ab/abcdef…(sha256).pdf   → arquivo exatamente como foi enviado (nunca alterado)
 *
 * O nome é o hash SHA-256 do conteúdo: o mesmo arquivo nunca é gravado duas vezes.
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export function storageRoot(): string {
  const dir = process.env.STORAGE_DIR;
  if (!dir) throw new Error("STORAGE_DIR não está definida. Veja o arquivo .env.example.");
  return path.resolve(dir);
}

export function sha256(buffer: Uint8Array): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function originalKey(hash: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("Hash inválido");
  return path.posix.join("originais", hash.slice(0, 2), `${hash}.pdf`);
}

/** Caminho absoluto de uma chave, garantindo que nunca saia da pasta de armazenamento. */
export function absolutePath(key: string): string {
  const root = storageRoot();
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Caminho fora da área de armazenamento");
  return full;
}

/** Grava o arquivo original de forma atômica (arquivo temporário + renomear). */
export async function saveOriginal(buffer: Uint8Array, hash: string): Promise<string> {
  const key = originalKey(hash);
  const full = absolutePath(key);
  await mkdir(path.dirname(full), { recursive: true, mode: 0o750 });
  try {
    await stat(full);
    return key; // já existe (mesmo conteúdo)
  } catch {
    // segue para gravar
  }
  const tmp = `${full}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, buffer, { mode: 0o640, flag: "wx" });
    await rename(tmp, full);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
  return key;
}

export function openOriginal(key: string) {
  return createReadStream(absolutePath(key));
}

export async function fileSize(key: string): Promise<number> {
  return (await stat(absolutePath(key))).size;
}
