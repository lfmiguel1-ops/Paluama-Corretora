import type { Metadata } from "next";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Esqueci minha senha" };

export default function ForgotPasswordPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand-900">Esqueci minha senha</h1>
        <p className="mt-1 text-sm text-muted">
          Informe seu e-mail corporativo. Se houver uma conta ativa, enviaremos um link válido por 30 minutos.
        </p>
      </div>
      <ForgotPasswordForm />
    </div>
  );
}
