"use client";

import { useActionState, useEffect, useRef } from "react";
import { Alert, Button } from "./index";

export interface ActionState {
  error?: string;
  success?: string;
}

/**
 * Formulário ligado a uma Server Action: mostra erro/sucesso e desabilita o botão durante o envio.
 * A permissão é sempre conferida de novo no servidor, dentro da ação.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = "Salvando…",
  variant = "primary",
  resetOnSuccess = false,
  confirmMessage,
  className = "flex flex-col gap-4",
  encType,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  children?: React.ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  resetOnSuccess?: boolean;
  confirmMessage?: string;
  className?: string;
  encType?: "multipart/form-data";
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnSuccess && state.success) formRef.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form ref={formRef} action={formAction} className={className} encType={encType}>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.success ? <Alert tone="success">{state.success}</Alert> : null}
      {children}
      <div>
        <Button
          type="submit"
          variant={variant}
          disabled={pending}
          onClick={(e) => {
            if (confirmMessage && !window.confirm(confirmMessage)) e.preventDefault();
          }}
        >
          {pending ? pendingLabel : submitLabel}
        </Button>
      </div>
    </form>
  );
}
