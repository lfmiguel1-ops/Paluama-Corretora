import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { requirePermission } from "@/lib/server/session";
import { CreateUserForm } from "./create-user-form";

export const metadata: Metadata = { title: "Novo usuário" };

export default async function NewUserPage() {
  await requirePermission("users.manage");
  return (
    <>
      <PageHeader
        title="Novo usuário"
        description="O funcionário receberá por e-mail um convite válido por 72 horas para definir a própria senha."
        actions={
          <Link href="/admin/usuarios" className="text-sm text-brand-700 hover:underline">
            Voltar para a lista
          </Link>
        }
      />
      <Card>
        <CreateUserForm />
      </Card>
    </>
  );
}
