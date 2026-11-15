import { Field, Input, Select } from "@/components/ui";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/shared/permissions";

export function UserFormFields({
  defaults,
  emailLocked = false,
}: {
  defaults?: { name?: string; email?: string; department?: string | null; role?: Role };
  emailLocked?: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Nome completo" htmlFor="name">
        <Input id="name" name="name" required minLength={3} maxLength={200} defaultValue={defaults?.name} />
      </Field>
      <Field
        label="E-mail corporativo"
        htmlFor="email"
        hint={emailLocked ? "O e-mail identifica a conta e não pode ser alterado." : undefined}
      >
        <Input
          id="email"
          name="email"
          type="email"
          required={!emailLocked}
          disabled={emailLocked}
          maxLength={320}
          defaultValue={defaults?.email}
        />
      </Field>
      <Field label="Departamento ou unidade" htmlFor="department">
        <Input id="department" name="department" maxLength={120} defaultValue={defaults?.department ?? ""} />
      </Field>
      <Field label="Perfil de acesso" htmlFor="role">
        <Select id="role" name="role" defaultValue={defaults?.role ?? "funcionario"}>
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

export function RoleHelp() {
  return (
    <ul className="space-y-1 text-xs text-muted">
      <li>
        <strong className="text-foreground">Administrador:</strong> controla usuários, documentos, parâmetros e
        relatórios.
      </li>
      <li>
        <strong className="text-foreground">Gestor documental:</strong> cadastra seguradoras, produtos e documentos, e
        aprova documentos.
      </li>
      <li>
        <strong className="text-foreground">Funcionário:</strong> consulta documentos e usa o agente de IA.
      </li>
    </ul>
  );
}
