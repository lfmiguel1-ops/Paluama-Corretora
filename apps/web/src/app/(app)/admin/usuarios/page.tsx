import type { Metadata } from "next";
import Link from "next/link";
import { Card, Input, PageHeader, Select } from "@/components/ui";
import { requirePermission } from "@/lib/server/session";
import { listUsers } from "@/lib/server/users";
import { STATUS_LABELS, STATUSES } from "@/lib/shared/permissions";
import { formatDateTime, RoleBadge, StatusBadge } from "./user-badges";

export const metadata: Metadata = { title: "Usuários" };

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ busca?: string; situacao?: string }>;
}) {
  const actor = await requirePermission("users.manage");
  const { busca = "", situacao = "" } = await searchParams;
  const all = await listUsers(actor);
  const term = busca.trim().toLowerCase();
  const users = all.filter(
    (u) =>
      (!term || u.name.toLowerCase().includes(term) || u.email.includes(term) || (u.department ?? "").toLowerCase().includes(term)) &&
      (!situacao || u.status === situacao),
  );

  return (
    <>
      <PageHeader
        title="Usuários"
        description="Funcionários com acesso à Central. Não há cadastro público: cada acesso é criado aqui e ativado por convite."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin/usuarios/importar"
              className="inline-flex min-h-10 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium hover:bg-brand-50"
            >
              Importar CSV
            </Link>
            <Link
              href="/admin/usuarios/novo"
              className="inline-flex min-h-10 items-center rounded-md bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-600"
            >
              Novo usuário
            </Link>
          </div>
        }
      />
      <Card>
        <form className="mb-4 flex flex-wrap gap-3" role="search">
          <label className="sr-only" htmlFor="busca">
            Buscar
          </label>
          <Input
            id="busca"
            name="busca"
            placeholder="Buscar por nome, e-mail ou departamento"
            defaultValue={busca}
            className="max-w-sm"
          />
          <label className="sr-only" htmlFor="situacao">
            Situação
          </label>
          <Select id="situacao" name="situacao" defaultValue={situacao} className="max-w-48">
            <option value="">Todas as situações</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
          <button type="submit" className="rounded-md border border-border px-4 text-sm hover:bg-brand-50">
            Filtrar
          </button>
        </form>

        <p className="mb-2 text-xs text-muted">
          {users.length} de {all.length} usuário(s)
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr>
                <th className="py-2 pr-4 font-medium">Nome</th>
                <th className="py-2 pr-4 font-medium">Departamento</th>
                <th className="py-2 pr-4 font-medium">Perfil</th>
                <th className="py-2 pr-4 font-medium">Situação</th>
                <th className="py-2 pr-4 font-medium">Último acesso</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-border/60 last:border-0">
                  <td className="py-3 pr-4">
                    <span className="block font-medium">{u.name}</span>
                    <span className="block text-xs text-muted">{u.email}</span>
                  </td>
                  <td className="py-3 pr-4">{u.department ?? "—"}</td>
                  <td className="py-3 pr-4">
                    <RoleBadge role={u.role} />
                  </td>
                  <td className="py-3 pr-4">
                    <StatusBadge status={u.status} pendingInvitation={u.pendingInvitation} />
                  </td>
                  <td className="py-3 pr-4 text-muted">{formatDateTime(u.lastLoginAt)}</td>
                  <td className="py-3 text-right">
                    <Link href={`/admin/usuarios/${u.id}`} className="text-brand-700 hover:underline">
                      Gerenciar
                    </Link>
                  </td>
                </tr>
              ))}
              {users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted">
                    Nenhum usuário encontrado.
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
