"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui";
import { submitPdfAction } from "../biblioteca/actions";

type Option = { id: string; name: string };

export function SubmitPdfForm({ insurers, lines, maxMb }: { insurers: Option[]; lines: Option[]; maxMb: number }) {
  return (
    <ActionForm action={submitPdfAction} submitLabel="Anexar" pendingLabel="Enviando…" resetOnSuccess encType="multipart/form-data">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Seguradora" htmlFor="sub-insurer" hint="O nome conhecido (ex.: Porto Seguro).">
          <Input id="sub-insurer" name="insurerName" required minLength={2} maxLength={120} list="sub-insurers" autoComplete="off" />
          <datalist id="sub-insurers">{insurers.map((i) => <option key={i.id} value={i.name} />)}</datalist>
        </Field>
        <Field label="Ramo" htmlFor="sub-line" hint="Em branco: identificado pelo nome do arquivo.">
          <Select id="sub-line" name="lineId" defaultValue="">
            <option value="">Identificar automaticamente</option>
            {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Produto (se souber)" htmlFor="sub-product" hint="Ex.: Habitual, Essencial. Em branco: o nome do ramo.">
          <Input id="sub-product" name="productName" maxLength={80} />
        </Field>
        <Field label="Observação (opcional)" htmlFor="sub-notes">
          <Input id="sub-notes" name="notes" maxLength={500} placeholder="Ex.: recebido do comercial da seguradora em 10/12" />
        </Field>
      </div>
      <Field label={`Arquivo PDF (até ${maxMb} MB)`} htmlFor="sub-file">
        <Input id="sub-file" name="file" type="file" accept="application/pdf,.pdf" required />
      </Field>
    </ActionForm>
  );
}
