import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata: Metadata = { title: "Redefinir senha" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand-900">Definir nova senha</h1>
        <p className="mt-1 text-sm text-muted">Ao salvar, todas as sessões abertas com a senha antiga serão encerradas.</p>
      </div>
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <>
          <Alert tone="error">Link inválido. Peça um novo link de recuperação.</Alert>
          <Link href="/esqueci-senha" className="text-center text-sm text-brand-700 hover:underline">
            Pedir novo link
          </Link>
        </>
      )}
    </div>
  );
}
