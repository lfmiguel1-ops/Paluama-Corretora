"use client";

import { useRef, useState } from "react";
import { NewPasswordFields, validateNewPassword } from "@/components/auth/new-password-fields";
import { Alert, Button, Field, Input } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";

export function ChangePasswordForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const problem = validateNewPassword(form);
    if (problem) {
      setMessage({ tone: "error", text: problem });
      return;
    }
    setPending(true);
    setMessage(null);
    const { error } = await authClient.changePassword({
      currentPassword: String(form.get("current") ?? ""),
      newPassword: String(form.get("password") ?? ""),
      revokeOtherSessions: true,
    });
    setPending(false);
    if (error) {
      setMessage({ tone: "error", text: authErrorMessage(error) });
      return;
    }
    formRef.current?.reset();
    setMessage({ tone: "success", text: "Senha alterada. As outras sessões foram encerradas." });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
      <Field label="Senha atual" htmlFor="current">
        <Input id="current" name="current" type="password" autoComplete="current-password" required />
      </Field>
      <NewPasswordFields />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando…" : "Trocar senha"}
        </Button>
      </div>
    </form>
  );
}
