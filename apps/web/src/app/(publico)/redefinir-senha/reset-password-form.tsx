"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NewPasswordFields, validateNewPassword } from "@/components/auth/new-password-fields";
import { Alert, Button } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const problem = validateNewPassword(form);
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError(null);
    const { error } = await authClient.resetPassword({ token, newPassword: String(form.get("password")) });
    if (error) {
      setError(authErrorMessage(error));
      setPending(false);
      return;
    }
    router.replace("/entrar?aviso=senha");
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <NewPasswordFields />
      <Button type="submit" disabled={pending}>
        {pending ? "Salvando…" : "Salvar nova senha"}
      </Button>
      <Link href="/esqueci-senha" className="text-center text-sm text-muted hover:underline">
        O link expirou? Peça outro
      </Link>
    </form>
  );
}
