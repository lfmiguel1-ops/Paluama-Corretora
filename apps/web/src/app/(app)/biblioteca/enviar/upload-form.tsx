"use client";

import { useState } from "react";
import { DOCUMENT_TYPE_LABELS } from "@paluama/core/labels";
import type { CatalogOptions } from "@/lib/server/library/catalog";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { inspectUrlAction, uploadAction } from "../actions";

function VersionFields() {
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-2 text-sm font-semibold text-brand-900">Versão do arquivo</legend>
      <Field label="Versão" htmlFor="versionLabel" hint="Como aparece no documento, ex.: 3.0, 03/2025, Processo SUSEP nº…">
        <Input id="versionLabel" name="versionLabel" required maxLength={60} />
      </Field>
      <Field label="Data de publicação" htmlFor="publishedAt">
        <Input id="publishedAt" name="publishedAt" type="date" />
      </Field>
      <Field label="Início de vigência (se conhecido)" htmlFor="validFrom">
        <Input id="validFrom" name="validFrom" type="date" />
      </Field>
      <Field label="Fim de vigência (se conhecido)" htmlFor="validUntil">
        <Input id="validUntil" name="validUntil" type="date" />
      </Field>
      <Field label="Origem (URL pública, opcional)" htmlFor="sourceUrl">
        <Input id="sourceUrl" name="sourceUrl" type="url" placeholder="https://" />
      </Field>
      <Field label="Observações da versão" htmlFor="versionNotes">
        <Input id="versionNotes" name="versionNotes" maxLength={2000} />
      </Field>
    </fieldset>
  );
}

/** Origem do arquivo: do computador ou de um endereço público da seguradora. */
function SourceFields({ maxMb }: { maxMb: number }) {
  const [mode, setMode] = useState<"arquivo" | "url">("arquivo");
  const [url, setUrl] = useState("");
  const [links, setLinks] = useState<Array<{ url: string; text: string }> | null>(null);
  const [info, setInfo] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function inspect() {
    if (!url.trim()) return setInfo({ tone: "error", text: "Informe o endereço." });
    setBusy(true);
    setInfo(null);
    setLinks(null);
    const r = await inspectUrlAction(url.trim());
    setBusy(false);
    if (!r.ok) return setInfo({ tone: "error", text: r.error });
    if (r.result.kind === "pdf") {
      setInfo({ tone: "success", text: `PDF encontrado: ${r.result.filename} (${Math.ceil(r.result.size / 1024)} KB). Preencha os dados e envie.` });
    } else if (r.result.links.length === 0) {
      setInfo({ tone: "error", text: "A página não tem links para PDF." });
    } else {
      setLinks(r.result.links);
      setInfo({ tone: "info", text: `${r.result.links.length} PDF(s) encontrado(s) na página. Escolha um.` });
    }
  }

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-semibold text-brand-900">Arquivo</legend>
      <input type="hidden" name="sourceMode" value={mode} />
      <div className="flex flex-wrap gap-2 text-sm">
        {(["arquivo", "url"] as const).map((m) => (
          <label key={m} className={`cursor-pointer rounded-full border px-3 py-1 ${mode === m ? "border-brand-700 bg-brand-50 font-medium text-brand-700" : "border-border"}`}>
            <input type="radio" name="_modo" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
            {m === "arquivo" ? "Arquivo do computador" : "Endereço público (URL)"}
          </label>
        ))}
      </div>
      {mode === "arquivo" ? (
        <Field label="Arquivo PDF" htmlFor="file" hint={`Somente PDF, até ${maxMb} MB.`}>
          <Input id="file" name="file" type="file" accept="application/pdf,.pdf" required className="py-2" />
        </Field>
      ) : (
        <>
          <Field label="Endereço do PDF ou da página da seguradora" htmlFor="url" hint="Somente páginas públicas (sem login). O arquivo é baixado e passa pela mesma revisão de um envio comum.">
            <div className="flex flex-wrap gap-2">
              <Input id="url" name="url" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.seguradora.com.br/…" className="min-w-0 flex-1" />
              <Button type="button" variant="secondary" disabled={busy} onClick={inspect}>
                {busy ? "Verificando…" : "Verificar / procurar PDFs na página"}
              </Button>
            </div>
          </Field>
          {info ? <Alert tone={info.tone === "info" ? "info" : info.tone}>{info.text}</Alert> : null}
          {links ? (
            <ul className="max-h-64 overflow-auto rounded-md border border-border text-sm">
              {links.map((l) => (
                <li key={l.url} className="border-b border-border/60 last:border-0">
                  <button type="button" className="w-full px-3 py-2 text-left hover:bg-brand-50" onClick={() => { setUrl(l.url); setLinks(null); setInfo({ tone: "success", text: "PDF escolhido. Preencha os dados e envie." }); }}>
                    <span className="block font-medium">{l.text}</span>
                    <span className="block truncate text-xs text-muted">{l.url}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="monitor" defaultChecked className="size-4" />
            Verificar toda semana se o arquivo mudou na origem (só avisa; nada é substituído)
          </label>
        </>
      )}
    </fieldset>
  );
}

export function NewDocumentForm({ options, maxMb }: { options: CatalogOptions; maxMb: number }) {
  const [insurerId, setInsurerId] = useState("");
  const [lineId, setLineId] = useState("");
  const modalities = options.lines.find((l) => l.id === lineId)?.modalities ?? [];
  const products = options.products.filter((p) => p.insurerId === insurerId && (!lineId || p.lineId === lineId));
  return (
    <ActionForm action={uploadAction.bind(null, null)} submitLabel="Enviar para processamento" pendingLabel="Enviando…" className="flex flex-col gap-6">
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-brand-900">Documento</legend>
        <Field label="Seguradora" htmlFor="insurerId">
          <Select id="insurerId" name="insurerId" required value={insurerId} onChange={(e) => setInsurerId(e.target.value)}>
            <option value="">Selecione…</option>
            {options.insurers.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Ramo" htmlFor="lineId">
          <Select id="lineId" name="lineId" required value={lineId} onChange={(e) => setLineId(e.target.value)}>
            <option value="">Selecione…</option>
            {options.lines.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Modalidade (opcional)" htmlFor="modalityId">
          <Select id="modalityId" name="modalityId" key={lineId}>
            <option value="">—</option>
            {modalities.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tipo de documento" htmlFor="documentType">
          <Select id="documentType" name="documentType" required defaultValue="condicoes_gerais">
            {Object.entries(DOCUMENT_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Nome do documento" htmlFor="title" hint="Ex.: Condições Gerais – Seguro Empresarial">
          <Input id="title" name="title" required maxLength={300} />
        </Field>
        <Field label="Código ou identificação (opcional)" htmlFor="code" hint="Ex.: nº do processo SUSEP">
          <Input id="code" name="code" maxLength={120} />
        </Field>
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-sm font-medium">Produtos a que se aplica (opcional)</p>
          {insurerId === "" ? (
            <p className="text-xs text-muted">Escolha a seguradora para ver os produtos.</p>
          ) : products.length === 0 ? (
            <p className="text-xs text-muted">Nenhum produto cadastrado para esta seguradora{lineId ? " neste ramo" : ""}.</p>
          ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {products.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="productIds" value={p.id} className="size-4" /> {p.name}
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="sm:col-span-2">
          <Field label="Observações (opcional)" htmlFor="notes">
            <Input id="notes" name="notes" maxLength={2000} />
          </Field>
        </div>
      </fieldset>
      <VersionFields />
      <SourceFields maxMb={maxMb} />
    </ActionForm>
  );
}

export function NewVersionForm({ documentId, maxMb }: { documentId: string; maxMb: number }) {
  return (
    <ActionForm action={uploadAction.bind(null, documentId)} submitLabel="Enviar nova versão" pendingLabel="Enviando…" className="flex flex-col gap-6">
      <VersionFields />
      <SourceFields maxMb={maxMb} />
    </ActionForm>
  );
}
