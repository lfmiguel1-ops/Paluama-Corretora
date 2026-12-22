import type { Metadata } from "next";
import { alias } from "drizzle-orm/pg-core";
import { desc, eq, like, sql } from "drizzle-orm";
import { auditLogs, getDb, users } from "@paluama/db";
import { Card, PageHeader, Select } from "@/components/ui";
import { requirePermission } from "@/lib/server/session";
import { AUDIT_LABELS } from "@/lib/shared/audit-labels";
import { formatDateTime } from "../usuarios/user-badges";
import { ConfigTabs } from "@/app/(app)/config-tabs";


export const metadata: Metadata = { title: "Auditoria" };

const LIMIT = 200;
const GROUPS: Record<string, string> = { auth: "Acessos e senhas", user: "Gestão de usuários" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ grupo?: string }> }) {
  await requirePermission("audit.view");
  const { grupo = "" } = await searchParams;
  const actor = alias(users, "actor");
  const target = alias(users, "target");
  const rows = await getDb()
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      createdAt: auditLogs.createdAt,
      ipAddress: auditLogs.ipAddress,
      details: auditLogs.details,
      actorName: actor.name,
      targetName: target.name,
    })
    .from(auditLogs)
    .leftJoin(actor, eq(actor.id, auditLogs.actorUserId))
    .leftJoin(target, sql`${target.id}::text = ${auditLogs.targetId}`)
    .where(GROUPS[grupo] ? like(auditLogs.action, `${grupo}.%`) : undefined)
    .orderBy(desc(auditLogs.createdAt))
    .limit(LIMIT);

  return (
    <>
      <ConfigTabs current="auditoria" />
      <PageHeader
        title="Auditoria"
        description={`Registro de acessos e ações administrativas (últimos ${LIMIT} eventos). Senhas e tokens nunca são registrados.`}
      />
      <Card>
        <form className="mb-4 flex gap-3">
          <label className="sr-only" htmlFor="grupo">
            Tipo de evento
          </label>
          <Select id="grupo" name="grupo" defaultValue={grupo} className="max-w-64">
            <option value="">Todos os eventos</option>
            {Object.entries(GROUPS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
          <button type="submit" className="rounded-md border border-border px-4 text-sm hover:bg-brand-50">
            Filtrar
          </button>
        </form>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr>
                <th className="py-2 pr-4 font-medium">Data e hora</th>
                <th className="py-2 pr-4 font-medium">Quem</th>
                <th className="py-2 pr-4 font-medium">Ação</th>
                <th className="py-2 pr-4 font-medium">Sobre</th>
                <th className="py-2 font-medium">IP</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const email = typeof r.details?.email === "string" ? r.details.email : null;
                return (
                  <tr key={r.id} className="border-b border-border/60 last:border-0">
                    <td className="whitespace-nowrap py-2 pr-4 text-muted">{formatDateTime(r.createdAt)}</td>
                    <td className="py-2 pr-4">{r.actorName ?? (email ? <span className="text-muted">{email}</span> : "Sistema")}</td>
                    <td className="py-2 pr-4">{AUDIT_LABELS[r.action] ?? r.action}</td>
                    <td className="py-2 pr-4 text-muted">{r.targetName && r.targetName !== r.actorName ? r.targetName : "—"}</td>
                    <td className="py-2 text-muted">{r.ipAddress ?? "—"}</td>
                  </tr>
                );
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-muted">
                    Nenhum evento registrado.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
