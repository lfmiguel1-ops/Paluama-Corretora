import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Card, PageHeader } from "@/components/ui";
import { requirePermission } from "@/lib/server/session";
import { getUserForAdmin, listUsers } from "@/lib/server/users";
import { isRole } from "@/lib/shared/permissions";
import { formatDateTime, RoleBadge, StatusBadge } from "../user-badges";
import { EditUserForm, ResendInvitationForm, StatusForm } from "./manage-forms";

export const metadata: Metadata = { title: "Gerenciar usuário" };

export default async function ManageUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aviso?: string }>;
}) {
  const actor = await requirePermission("users.manage");
  const { id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getUserForAdmin(id, actor);
  if (!user || !isRole(user.role)) notFound();
  const pendingInvitation = (await listUsers(actor)).find((u) => u.id === id)?.pendingInvitation ?? false;
  const isSelf = user.id === actor.id;

  return (
    <>
      <PageHeader
        title={user.name}
        description={user.email}
        actions={
          <Link href="/admin/usuarios" className="text-sm text-brand-700 hover:underline">
            Voltar para a lista
          </Link>
        }
      />
      {aviso === "convite" ? (
        <div className="mb-6">
          <Alert tone="success">Usuário cadastrado e convite enviado por e-mail.</Alert>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card title="Dados do usuário">
          <EditUserForm
            userId={user.id}
            defaults={{ name: user.name, email: user.email, department: user.department, role: user.role }}
          />
        </Card>

        <div className="flex flex-col gap-6">
          <Card title="Situação">
            <dl className="mb-4 grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-muted">Situação</dt>
              <dd>
                <StatusBadge status={user.status} pendingInvitation={pendingInvitation} />
              </dd>
              <dt className="text-muted">Perfil</dt>
              <dd>
                <RoleBadge role={user.role} />
              </dd>
              <dt className="text-muted">Criado em</dt>
              <dd>{formatDateTime(user.createdAt)}</dd>
              <dt className="text-muted">Último acesso</dt>
              <dd>{formatDateTime(user.lastLoginAt)}</dd>
            </dl>
            {isSelf ? (
              <p className="text-xs text-muted">Você não pode suspender ou inativar a sua própria conta.</p>
            ) : (
              <StatusForm userId={user.id} status={user.status} />
            )}
          </Card>

          {pendingInvitation && user.status === "ativo" ? (
            <Card title="Convite" description="Este usuário ainda não definiu a senha.">
              <ResendInvitationForm userId={user.id} />
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
