"use client";

import { useActionState } from "react";
import { Alert, Badge, Button, Field, Input } from "@/components/ui";
import { importCsvAction, type ImportState } from "../actions";

const STATUS_COLOR = { criado: "green", ignorado: "gray", erro: "red" } as const;

export function ImportForm() {
  const [state, formAction, pending] = useActionState<ImportState, FormData>(importCsvAction, {});
  const created = state.results?.filter((r) => r.status === "criado").length ?? 0;
  return (
    <div className="flex flex-col gap-5">
      <form action={formAction} className="flex flex-col gap-4">
        {state.error ? <Alert tone="error">{state.error}</Alert> : null}
        <Field label="Arquivo CSV" htmlFor="file">
          <Input id="file" name="file" type="file" accept=".csv,text/csv" required className="py-2" />
        </Field>
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Importando…" : "Importar e enviar convites"}
          </Button>
        </div>
      </form>

      {state.results ? (
        <div>
          <Alert tone={created > 0 ? "success" : "warning"}>
            {created} usuário(s) criado(s) de {state.results.length} linha(s).
          </Alert>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted">
                <tr>
                  <th className="py-2 pr-4 font-medium">Linha</th>
                  <th className="py-2 pr-4 font-medium">E-mail</th>
                  <th className="py-2 pr-4 font-medium">Resultado</th>
                  <th className="py-2 font-medium">Detalhe</th>
                </tr>
              </thead>
              <tbody>
                {state.results.map((r) => (
                  <tr key={r.line} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-4">{r.line}</td>
                    <td className="py-2 pr-4">{r.email || "—"}</td>
                    <td className="py-2 pr-4">
                      <Badge color={STATUS_COLOR[r.status]}>{r.status}</Badge>
                    </td>
                    <td className="py-2 text-muted">{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
