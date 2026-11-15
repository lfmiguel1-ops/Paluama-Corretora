import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, glossaryTerms } from "@paluama/db";
import { writeAudit } from "../audit";
import { assertCan, isUniqueViolation, LibraryError, optionalText, parseOrThrow, type LibraryActor } from "./common";

const schema = z.object({
  term: z.string().trim().min(2, "Informe o termo.").max(80, "Termo muito longo."),
  relatedTerms: z
    .string()
    .transform((v) => [...new Set(v.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))])
    .pipe(z.array(z.string().max(80, "Termo relacionado muito longo.")).min(1, "Informe ao menos um termo relacionado.").max(30)),
  note: optionalText(500, "Observação"),
  active: z.boolean().default(true),
});

export async function listGlossary() {
  return getDb().select().from(glossaryTerms).orderBy(asc(glossaryTerms.term));
}

/** Os termos relacionados ampliam a busca; NÃO significam que tenham o mesmo tratamento contratual. */
export async function saveGlossaryTerm(input: z.input<typeof schema>, actor: LibraryActor, id?: string) {
  assertCan(actor, "documents.manage");
  const data = parseOrThrow(schema, input);
  try {
    if (id) {
      await getDb().update(glossaryTerms).set(data).where(eq(glossaryTerms.id, id));
    } else {
      await getDb().insert(glossaryTerms).values({ ...data, createdBy: actor.id });
    }
  } catch (error) {
    if (isUniqueViolation(error)) throw new LibraryError(`O termo "${data.term}" já está no glossário.`);
    throw error;
  }
  await writeAudit({ action: "glossary.save", actorUserId: actor.id, targetType: "glossary_term", targetId: id, ipAddress: actor.ipAddress, details: { term: data.term } });
}
