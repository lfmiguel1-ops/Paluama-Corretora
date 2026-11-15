"use client";

import { Field, Input } from "@/components/ui";
import { checkPassword, PASSWORD_HINT, PASSWORD_MAX_LENGTH } from "@/lib/shared/password-policy";

/** Campos "nova senha" + "confirmar", com a mesma regra validada no servidor. */
export function NewPasswordFields({ error }: { error?: string }) {
  return (
    <>
      <Field label="Nova senha" htmlFor="password" hint={PASSWORD_HINT} error={error}>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          maxLength={PASSWORD_MAX_LENGTH}
        />
      </Field>
      <Field label="Confirme a nova senha" htmlFor="confirm">
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </Field>
    </>
  );
}

/** Valida no navegador antes de enviar (o servidor valida de novo). */
export function validateNewPassword(form: FormData): string | null {
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  const problem = checkPassword(password);
  if (problem) return problem;
  if (password !== confirm) return "As senhas não conferem.";
  return null;
}
