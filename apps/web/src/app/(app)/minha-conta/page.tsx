import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/server/session";
import { ROLE_LABELS } from "@/lib/shared/permissions";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Minha conta" };

export default async function MyAccountPage() {
  const user = await requireUser();
  return (
    <>
      <PageHeader title="Minha conta" description="Seus dados de acesso e opções de segurança." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Dados">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted">Nome</dt>
            <dd>{user.name}</dd>
            <dt className="text-muted">E-mail</dt>
            <dd className="break-all">{user.email}</dd>
            <dt className="text-muted">Departamento</dt>
            <dd>{user.department ?? "—"}</dd>
            <dt className="text-muted">Perfil</dt>
            <dd>{ROLE_LABELS[user.role]}</dd>
          </dl>
          <p className="mt-4 text-xs text-muted">Para corrigir nome, departamento ou perfil, fale com o administrador.</p>
        </Card>
        <Card title="Trocar senha" description="Ao trocar, as outras sessões abertas (outros computadores ou celulares) são encerradas.">
          <ChangePasswordForm />
        </Card>
      </div>
    </>
  );
}
