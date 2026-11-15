"use client";

import { useActionState } from "react";
import { Alert, Button } from "@/components/ui";
import type { Role, Status } from "@/lib/shared/permissions";
import {
  resendInvitationAction,
  setStatusAction,
  updateUserAction,
  type UserFormState,
} from "../actions";
import { InvitationLink } from "../invitation-link";
import { RoleHelp, UserFormFields } from "../user-form-fields";

function Feedback({ state }: { state: UserFormState }) {
  return (
    <>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.success ? <Alert tone="success">{state.success}</Alert> : null}
      {state.invitationUrl ? <InvitationLink url={state.invitationUrl} /> : null}
    </>
  );
}

export function EditUserForm({
  userId,
  defaults,
}: {
  userId: string;
  defaults: { name: string; email: string; department: string | null; role: Role };
}) {
  const [state, formAction, pending] = useActionState<UserFormState, FormData>(
    updateUserAction.bind(null, userId),
    {},
  );
  return (
    <form action={formAction} className="flex flex-col gap-5">
      <Feedback state={state} />
      <UserFormFields defaults={defaults} emailLocked />
      <RoleHelp />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando…" : "Salvar alterações"}
        </Button>
      </div>
    </form>
  );
}

export function StatusForm({ userId, status }: { userId: string; status: Status }) {
  const [state, formAction, pending] = useActionState<UserFormState, FormData>(
    setStatusAction.bind(null, userId),
    {},
  );
  const confirmAndSubmit = (message: string) => (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!window.confirm(message)) event.preventDefault();
  };
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Feedback state={state} />
      <div className="flex flex-wrap gap-2">
        {status !== "ativo" ? (
          <Button type="submit" name="status" value="ativo" disabled={pending}>
            Reativar acesso
          </Button>
        ) : null}
        {status !== "suspenso" ? (
          <Button
            type="submit"
            name="status"
            value="suspenso"
            variant="danger"
            disabled={pending}
            onClick={confirmAndSubmit("Suspender este usuário? Ele perderá o acesso imediatamente.")}
          >
            Suspender
          </Button>
        ) : null}
        {status !== "inativo" ? (
          <Button
            type="submit"
            name="status"
            value="inativo"
            variant="secondary"
            disabled={pending}
            onClick={confirmAndSubmit("Inativar este usuário (ex.: desligamento)? O acesso será encerrado imediatamente.")}
          >
            Inativar
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        Suspenso: bloqueio temporário. Inativo: desligamento. Em ambos os casos o acesso é revogado na hora e o
        histórico é preservado.
      </p>
    </form>
  );
}

export function ResendInvitationForm({ userId }: { userId: string }) {
  const [state, formAction, pending] = useActionState<UserFormState>(resendInvitationAction.bind(null, userId), {});
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Feedback state={state} />
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Enviando…" : "Reenviar convite"}
        </Button>
      </div>
    </form>
  );
}
