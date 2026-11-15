import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Acesso negado" };

export default function AccessDeniedPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold text-brand-900">Acesso negado</h1>
      <p className="text-sm text-muted">
        O seu perfil não tem permissão para abrir esta página. Se precisar desse acesso, fale com o administrador da
        plataforma.
      </p>
      <Link href="/" className="text-sm text-brand-700 hover:underline">
        Voltar ao início
      </Link>
    </div>
  );
}
