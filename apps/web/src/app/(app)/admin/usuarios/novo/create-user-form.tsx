"use client";

import { useActionState } from "react";
import { Alert, Button } from "@/components/ui";
import { createUserAction, type UserFormState } from "../actions";
import { InvitationLink } from "../invitation-link";
import { RoleHelp, UserFormFields } from "../user-form-fields";

export function CreateUserForm() {
  const [state, formAction, pending] = useActionState<UserFormState, FormData>(createUserAction, {});
  if (state.invitationUrl) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="success">{state.success}</Alert>
        <InvitationLink url={state.invitationUrl} />
      </div>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-5">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <UserFormFields />
      <RoleHelp />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Cadastrando…" : "Cadastrar e enviar convite"}
        </Button>
      </div>
    </form>
  );
}
