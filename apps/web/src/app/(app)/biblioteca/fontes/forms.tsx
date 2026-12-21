"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Badge, Field, Input, Select } from "@/components/ui";
import { fileName, fmtDate } from "./format";
import { approveSourceLinksAction, checkSourcePageAction, createSourcePageAction, toggleSourcePageAction } from "../actions";

type Option = { id: string; name: string };

export function NewPageForm({ insurers }: { insurers: Option[] }) {
  return (
    <ActionForm action={createSourcePageAction} submitLabel="Cadastrar e montar a lista" pendingLabel="Lendo a página…">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Field label="Seguradora" htmlFor="sp-insurer" hint="O nome conhecido (ex.: Porto Seguro). Se for nova, é cadastrada automaticamente.">
          <Input id="sp-insurer" name="insurerName" required minLength={2} maxLength={120} list="sp-insurers" autoComplete="off" placeholder="Ex.: Porto Seguro" />
          <datalist id="sp-insurers">{insurers.map((i) => <option key={i.id} value={i.name} />)}</datalist>
        </Field>
        <Field label="Endereço da página no site da seguradora" htmlFor="sp-url" hint="A página que lista os PDFs de condições gerais. Nada é baixado agora: o sistema só monta a lista para você aprovar.">
          <Input id="sp-url" name="url" type="url" required placeholder="https://www.seguradora.com.br/condicoes-gerais/seguro-residencial" />
        </Field>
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

export interface AvailabilityRow {
  id: string;
  url: string;
  linkText: string;
  status: string;
  lineId: string | null;
  productName: string | null;
  linkDate: string | null;
  linkDateEnd: string | null;
  error: string | null;
  suggested: boolean;
  isNew: boolean;
}

function Row({ row, lines }: { row: AvailabilityRow; lines: Option[] }) {
  const p = `l-${row.id}`;
  const generic = !row.linkText || /^(download|baixar|pdf)$/i.test(row.linkText.trim());
  return (
    <tr className="border-b border-border/60 align-top last:border-0">
      <td className="py-2 pr-2">
        <input
          type="checkbox"
          name="sel"
          value={row.id}
          defaultChecked={row.suggested}
          aria-label={`Marcar ${fileName(row.url)}`}
          className="mt-2 size-4 accent-brand-700"
        />
      </td>
      <td className="py-2 pr-3">
        <a href={row.url} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-brand-700 hover:underline">
          {fileName(row.url)}
        </a>
        {!generic ? <div className="text-xs text-muted">{row.linkText}</div> : null}
        <div className="mt-1 flex flex-wrap gap-1">
          {row.isNew ? <Badge color="blue">Novo</Badge> : null}
          {row.suggested ? <Badge color="green">Versão atual</Badge> : null}
          {!row.linkDate ? <Badge color="amber">Sem data no nome: confira antes de marcar</Badge> : null}
          {row.status === "erro" ? <Badge color="red">Falhou ao baixar</Badge> : null}
        </div>
        {row.status === "erro" && row.error ? <p className="mt-1 text-xs text-red-700">{row.error}</p> : null}
      </td>
      <td className="py-2 pr-3">
        <Select id={`${p}-line`} name={`line_${row.id}`} defaultValue={row.lineId ?? ""} aria-label="Ramo" className="min-w-36">
          <option value="">A classificar…</option>
          {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </td>
      <td className="py-2 pr-3">
        <Input id={`${p}-product`} name={`product_${row.id}`} defaultValue={row.productName ?? ""} placeholder="Nome do ramo" aria-label="Produto" maxLength={80} className="min-w-36" />
      </td>
      <td className="whitespace-nowrap py-2 pr-3 text-xs">
        {fmtDate(row.linkDate) ?? "—"}
        {row.linkDateEnd ? <div className="text-muted">até {fmtDate(row.linkDateEnd)}</div> : null}
      </td>
    </tr>
  );
}

function RowsTable({ rows, lines }: { rows: AvailabilityRow[]; lines: Option[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            <th className="py-2 pr-2 font-medium"><span className="sr-only">Baixar</span></th>
            <th className="py-2 pr-3 font-medium">Arquivo</th>
            <th className="py-2 pr-3 font-medium">Ramo</th>
            <th className="py-2 pr-3 font-medium">Produto</th>
            <th className="py-2 pr-3 font-medium">Data</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => <Row key={r.id} row={r} lines={lines} />)}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Lista de disponibilidade: o coordenador confere ramo/produto, marca o que deve ser baixado e aprova.
 * Vêm marcadas só as versões atuais de cada produto. PDFs com mais de 5 anos nem aparecem aqui.
 */
export function AvailabilityForm({ pageId, rows, ignored, lines }: { pageId: string; rows: AvailabilityRow[]; ignored: AvailabilityRow[]; lines: Option[] }) {
  return (
    <ActionForm
      action={approveSourceLinksAction.bind(null, pageId)}
      submitLabel="Aprovar e baixar os marcados"
      pendingLabel="Enviando para a fila…"
      confirmMessage="Baixar os PDFs marcados? Os que forem lidos sem ressalvas serão aprovados em seu nome e passam a valer nas respostas."
    >
      {rows.length ? <RowsTable rows={rows} lines={lines} /> : <p className="text-sm text-muted">Nada aguardando aprovação.</p>}
      {ignored.length ? (
        <details>
          <summary className="cursor-pointer text-sm text-brand-700">Tirados da lista ({ignored.length})</summary>
          <div className="mt-2"><RowsTable rows={ignored} lines={lines} /></div>
        </details>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>Para tirar PDFs que não são condições gerais (manuais, formulários): marque e use</span>
        <button type="submit" name="intent" value="ignorar" className="rounded-md border border-border px-2 py-1 text-foreground hover:bg-brand-50" formNoValidate>
          Tirar marcados da lista
        </button>
      </div>
    </ActionForm>
  );
}
