"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui";
import { saveGlossaryAction } from "../actions";

export function GlossaryForm({ item }: { item?: { id: string; term: string; relatedTerms: string[]; note: string | null; active: boolean } }) {
  const p = item?.id ?? "novo-termo";
  return (
    <ActionForm action={saveGlossaryAction.bind(null, item?.id ?? null)} submitLabel={item ? "Salvar" : "Incluir termo"} resetOnSuccess={!item}>
      <Field label="Termo" htmlFor={`${p}-term`} hint="Como os funcionários costumam perguntar. Ex.: enchente">
        <Input id={`${p}-term`} name="term" required defaultValue={item?.term} />
      </Field>
      <Field label="Termos relacionados" htmlFor={`${p}-rel`} hint="Separados por vírgula. Ex.: alagamento, inundação, danos por água">
        <Input id={`${p}-rel`} name="relatedTerms" required defaultValue={item?.relatedTerms.join(", ")} />
      </Field>
      <Field label="Observação (opcional)" htmlFor={`${p}-note`}>
        <Input id={`${p}-note`} name="note" defaultValue={item?.note ?? ""} />
      </Field>
      {item ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={item.active} className="size-4" /> Ativo
        </label>
      ) : null}
    </ActionForm>
  );
}
