import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { getDb, insuranceLines } from "@paluama/db";

export interface ConsultOptions {
  lines: Array<{ id: string; name: string; documentCount: number }>;
  insurersByLine: Record<string, Array<{ id: string; name: string }>>;
  productsByLine: Record<string, Array<{ id: string; name: string; insurerId: string }>>;
}

/** Ramos, seguradoras e produtos que têm documentos APROVADOS (os únicos usados na consulta). */
export async function consultOptions(): Promise<ConsultOptions> {
  const db = getDb();
  const lines = await db.select({ id: insuranceLines.id, name: insuranceLines.name }).from(insuranceLines).where(eq(insuranceLines.active, true)).orderBy(asc(insuranceLines.name));
  const scope = await db.execute<{ line_id: string; insurer_id: string; insurer_name: string; docs: number }>(sql`
    select d.line_id, i.id as insurer_id, i.name as insurer_name, count(distinct d.id)::int as docs
    from document_versions dv join documents d on d.id = dv.document_id join insurers i on i.id = d.insurer_id
    where dv.approval_status = 'aprovado' and dv.processing_status = 'processado'
    group by d.line_id, i.id, i.name order by i.name`);
  const products = await db.execute<{ line_id: string; id: string; name: string; insurer_id: string }>(sql`
    select distinct d.line_id, p.id, p.name, p.insurer_id
    from document_versions dv join documents d on d.id = dv.document_id
    join document_products dp on dp.document_id = d.id join insurance_products p on p.id = dp.product_id
    where dv.approval_status = 'aprovado' and p.active order by p.name`);
  const insurersByLine: ConsultOptions["insurersByLine"] = {};
  const docCount: Record<string, number> = {};
  for (const r of scope.rows) {
    (insurersByLine[r.line_id] ??= []).push({ id: r.insurer_id, name: r.insurer_name });
    docCount[r.line_id] = (docCount[r.line_id] ?? 0) + r.docs;
  }
  const productsByLine: ConsultOptions["productsByLine"] = {};
  for (const r of products.rows) (productsByLine[r.line_id] ??= []).push({ id: r.id, name: r.name, insurerId: r.insurer_id });
  return { lines: lines.map((l) => ({ ...l, documentCount: docCount[l.id] ?? 0 })), insurersByLine, productsByLine };
}
