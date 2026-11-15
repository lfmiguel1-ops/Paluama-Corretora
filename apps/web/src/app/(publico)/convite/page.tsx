import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui";
import { findValidInvitation } from "@/lib/server/users";
import { AcceptInvitationForm } from "./accept-form";

export const metadata: Metadata = { title: "Ativar acesso" };

export default async function InvitationPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const found = token ? await findValidInvitation(token) : null;

  if (!token || !found) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold text-brand-900">Convite indisponível</h1>
        <Alert tone="error">
          Este convite é inválido, já foi usado ou expirou. Peça um novo convite ao administrador da plataforma.
        </Alert>
        <Link href="/entrar" className="text-sm text-brand-700 hover:underline">
          Ir para o login
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand-900">Bem-vindo(a), {found.user.name.split(" ")[0]}</h1>
        <p className="mt-1 text-sm text-muted">
          Defina sua senha pessoal para acessar a Central de Inteligência com o e-mail{" "}
          <strong className="text-foreground">{found.user.email}</strong>.
        </p>
      </div>
      <AcceptInvitationForm token={token} email={found.user.email} />
    </div>
  );
}
