"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui";
import { checkSourcePageAction, createSourcePageAction, retrySourceLinkAction, setSourceLineAction, toggleSourcePageAction } from "../actions";

type Option = { id: string; name: string };

/** Nova fonte: só seguradora e endereço. O ramo é identificado sozinho; escolher é opcional. */
export function NewPageForm({ insurers, lines }: { insurers: Option[]; lines: Option[] }) {
  return (
    <ActionForm action={createSourcePageAction} submitLabel="Cadastrar e baixar" pendingLabel="Lendo a página…">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Field label="Seguradora" htmlFor="sp-insurer" hint="O nome conhecido (ex.: Porto Seguro). Se for nova, é cadastrada automaticamente.">
          <Input id="sp-insurer" name="insurerName" required minLength={2} maxLength={120} list="sp-insurers" autoComplete="off" placeholder="Ex.: Porto Seguro" />
          <datalist id="sp-insurers">{insurers.map((i) => <option key={i.id} value={i.name} />)}</datalist>
        </Field>
        <Field label="Endereço da página no site da seguradora" htmlFor="sp-url" hint="A página que lista os PDFs de condições gerais, ou o link direto de um PDF (ex.: .../Condicoes-Gerais-Auto_01.2025.pdf). Só é aceito se o site for da seguradora informada.">
          <Input id="sp-url" name="url" type="url" required placeholder="https://www.seguradora.com.br/condicoes-gerais/seguro-residencial" />
        </Field>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-brand-700">Escolher o ramo (opcional: o sistema identifica sozinho)</summary>
        <div className="mt-2 max-w-xs">
          <Select id="sp-line" name="lineId" defaultValue="" aria-label="Ramo">
            <option value="">Identificar automaticamente</option>
            {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </div>
      </details>
    </ActionForm>
  );
}

export function LineForm({ pageId, lines, current }: { pageId: string; lines: Option[]; current: string | null }) {
  return (
    <ActionForm action={setSourceLineAction.bind(null, pageId)} submitLabel={current ? "Trocar ramo" : "Usar este ramo"} pendingLabel="Salvando…" variant={current ? "secondary" : "primary"} className="flex flex-wrap items-end gap-2">
      <div className="min-w-48">
        <Select id={`line-${pageId}`} name="lineId" defaultValue={current ?? ""} aria-label="Ramo da fonte">
          <option value="">Escolha o ramo…</option>
          {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </div>
    </ActionForm>
  );
}

export function PageActions({ pageId, active }: { pageId: string; active: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionForm action={checkSourcePageAction.bind(null, pageId)} submitLabel="Verificar agora" pendingLabel="Lendo a página…" variant="secondary" className="flex flex-col gap-2" />
      <ActionForm action={toggleSourcePageAction.bind(null, pageId, !active)} submitLabel={active ? "Pausar acompanhamento" : "Reativar acompanhamento"} variant="ghost" className="flex flex-col gap-2" />
    </div>
  );
}

export function RetryButton({ pageId, linkId, lineId }: { pageId: string; linkId: string; lineId: string }) {
  return <ActionForm action={retrySourceLinkAction.bind(null, pageId, linkId, lineId)} submitLabel="Tentar de novo" pendingLabel="…" variant="ghost" className="flex flex-col gap-1" />;
}
