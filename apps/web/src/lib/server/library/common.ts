import "server-only";
import { z } from "zod";
import { can, type Permission } from "@/lib/shared/permissions";

/** Erro de regra de negócio da biblioteca, com mensagem pronta para a tela. */
export class LibraryError extends Error {}

export interface LibraryActor {
  id: string;
  role: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export function assertCan(actor: LibraryActor, permission: Permission) {
  if (!can(actor.role, permission)) {
    throw new LibraryError("Você não tem permissão para esta ação.");
  }
}

export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Dados inválidos.";
}

export function parseOrThrow<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new LibraryError(firstIssue(parsed.error));
  return parsed.data;
}

/** Texto opcional: vazio vira null. */
export const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: no máximo ${max} caracteres.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const optionalUuid = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .pipe(z.uuid("Seleção inválida.").nullable());

/** Data opcional no formato AAAA-MM-DD (campo de data do navegador). */
export const optionalDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida.");

/** Violação de chave única do PostgreSQL. */
export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}
