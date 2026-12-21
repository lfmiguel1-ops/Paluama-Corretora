import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Alert } from "@/components/ui";
import { getCurrentUser } from "@/lib/server/session";
import { LoginForm } from "./login-form";

// Sempre gerada na hora (depende de quem está logado).
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Entrar" };

const NOTICES: Record<string, { tone: "success" | "info"; text: string }> = {
  convite: { tone: "success", text: "Senha definida com sucesso. Agora é só entrar." },
  senha: { tone: "success", text: "Senha redefinida. Entre com a nova senha." },
  saiu: { tone: "info", text: "Você saiu da plataforma." },
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ aviso?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const { aviso } = await searchParams;
  const notice = aviso ? NOTICES[aviso] : undefined;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand-900">Entrar</h1>
        <p className="mt-1 text-sm text-muted">Use o seu e-mail corporativo e a senha pessoal.</p>
      </div>
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      <LoginForm />
    </div>
  );
}
