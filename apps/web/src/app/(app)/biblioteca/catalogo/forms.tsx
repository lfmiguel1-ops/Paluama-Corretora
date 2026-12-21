"use client";

import { useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui";
import {
  saveInsurerAction,
  saveLineAction,
  saveModalityAction,
  saveProductAction,
} from "../actions";

type Insurer = { id: string; name: string; legalName: string | null; susepCode: string | null; website: string | null; notes: string | null; active: boolean };
type Line = { id: string; name: string; description: string | null; keywords: string[]; active: boolean; modalities: Array<{ id: string; name: string; active: boolean }> };
type Product = { id: string; name: string; code: string | null; notes: string | null; active: boolean; insurerId: string; lineId: string; modalityId: string | null };

function ActiveCheckbox({ defaultChecked }: { defaultChecked: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name="active" defaultChecked={defaultChecked} className="size-4" /> Ativo (aparece nos formulários)
    </label>
  );
}

export function InsurerForm({ insurer }: { insurer?: Insurer }) {
  const p = insurer?.id ?? "nova-seguradora";
  return (
    <ActionForm action={saveInsurerAction.bind(null, insurer?.id ?? null)} submitLabel={insurer ? "Salvar" : "Cadastrar seguradora"} resetOnSuccess={!insurer}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome da seguradora" htmlFor={`${p}-name`}>
          <Input id={`${p}-name`} name="name" required defaultValue={insurer?.name} />
        </Field>
        <Field label="Razão social" htmlFor={`${p}-legal`}>
          <Input id={`${p}-legal`} name="legalName" defaultValue={insurer?.legalName ?? ""} />
        </Field>
        <Field label="Código SUSEP" htmlFor={`${p}-susep`}>
          <Input id={`${p}-susep`} name="susepCode" defaultValue={insurer?.susepCode ?? ""} />
        </Field>
        <Field label="Site" htmlFor={`${p}-site`}>
          <Input id={`${p}-site`} name="website" type="url" placeholder="https://" defaultValue={insurer?.website ?? ""} />
        </Field>
      </div>
      <Field label="Observações" htmlFor={`${p}-notes`}>
        <Input id={`${p}-notes`} name="notes" defaultValue={insurer?.notes ?? ""} />
      </Field>
      {insurer ? <ActiveCheckbox defaultChecked={insurer.active} /> : null}
    </ActionForm>
  );
}

export function LineForm({ line }: { line?: Line }) {
  const p = line?.id ?? "novo-ramo";
  return (
    <ActionForm action={saveLineAction.bind(null, line?.id ?? null)} submitLabel={line ? "Salvar" : "Cadastrar ramo"} resetOnSuccess={!line}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome do ramo" htmlFor={`${p}-name`}>
          <Input id={`${p}-name`} name="name" required defaultValue={line?.name} placeholder="Ex.: Empresarial" />
        </Field>
        <Field label="Descrição" htmlFor={`${p}-desc`}>
          <Input id={`${p}-desc`} name="description" defaultValue={line?.description ?? ""} />
        </Field>
      </div>
      <Field
        label="Palavras que identificam o ramo no nome dos PDFs"
        htmlFor={`${p}-kw`}
        hint="Separadas por vírgula. O nome do ramo já conta. Ex.: Residencial → resid, residencia. Usadas para classificar os PDFs das páginas das seguradoras."
      >
        <Input id={`${p}-kw`} name="keywords" defaultValue={line?.keywords.join(", ") ?? ""} placeholder="Ex.: resid, residencia" />
      </Field>
      {line ? <ActiveCheckbox defaultChecked={line.active} /> : null}
    </ActionForm>
  );
}

export function ModalityForm({ lineId, modality }: { lineId: string; modality?: { id: string; name: string; active: boolean } }) {
  const p = modality?.id ?? `nova-modalidade-${lineId}`;
  return (
    <ActionForm
      action={saveModalityAction.bind(null, modality?.id ?? null)}
      submitLabel={modality ? "Salvar" : "Adicionar modalidade"}
      variant={modality ? "primary" : "secondary"}
      resetOnSuccess={!modality}
      className="flex flex-wrap items-end gap-3"
    >
      <input type="hidden" name="lineId" value={lineId} />
      <div className="min-w-56 flex-1">
        <Field label={modality ? "Nome da modalidade" : "Nova modalidade"} htmlFor={`${p}-name`}>
          <Input id={`${p}-name`} name="name" required defaultValue={modality?.name} placeholder="Ex.: Comércio e serviços" />
        </Field>
      </div>
      {modality ? <ActiveCheckbox defaultChecked={modality.active} /> : null}
    </ActionForm>
  );
}

export function ProductForm({
  product,
  insurers,
  lines,
}: {
  product?: Product;
  insurers: Array<{ id: string; name: string }>;
  lines: Array<{ id: string; name: string; modalities: Array<{ id: string; name: string }> }>;
}) {
  const p = product?.id ?? "novo-produto";
  const [lineId, setLineId] = useState(product?.lineId ?? "");
  const modalities = lines.find((l) => l.id === lineId)?.modalities ?? [];
  return (
    <ActionForm action={saveProductAction.bind(null, product?.id ?? null)} submitLabel={product ? "Salvar" : "Cadastrar produto"} resetOnSuccess={!product}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Seguradora" htmlFor={`${p}-insurer`}>
          <Select id={`${p}-insurer`} name="insurerId" required defaultValue={product?.insurerId ?? ""}>
            <option value="">Selecione…</option>
            {insurers.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Ramo" htmlFor={`${p}-line`}>
          <Select id={`${p}-line`} name="lineId" required value={lineId} onChange={(e) => setLineId(e.target.value)}>
            <option value="">Selecione…</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Modalidade (opcional)" htmlFor={`${p}-modality`}>
          <Select id={`${p}-modality`} name="modalityId" defaultValue={product?.modalityId ?? ""} key={lineId}>
            <option value="">—</option>
            {modalities.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Nome do produto" htmlFor={`${p}-name`}>
          <Input id={`${p}-name`} name="name" required defaultValue={product?.name} />
        </Field>
        <Field label="Código (opcional)" htmlFor={`${p}-code`}>
          <Input id={`${p}-code`} name="code" defaultValue={product?.code ?? ""} />
        </Field>
        <Field label="Observações" htmlFor={`${p}-notes`}>
          <Input id={`${p}-notes`} name="notes" defaultValue={product?.notes ?? ""} />
        </Field>
      </div>
      {product ? <ActiveCheckbox defaultChecked={product.active} /> : null}
    </ActionForm>
  );
}
