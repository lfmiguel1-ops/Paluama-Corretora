"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui";
import {
  addRuleAction,
  checkSourcePageAction,
  createSourcePageAction,
  ignoreSourceLinkAction,
  importSourceLinkAction,
  removeRuleAction,
  toggleSourcePageAction,
} from "../actions";

type Option = { id: string; name: string };

export function NewPageForm({ insurers }: { insurers: Option[] }) {
  return (
    <ActionForm action={createSourcePageAction} submitLabel="Cadastrar e fazer a primeira leitura" pendingLabel="Lendo a página…">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Seguradora" htmlFor="sp-insurer">
          <Select id="sp-insurer" name="insurerId" required defaultValue="">
            <option value="" disabled>Escolha…</option>
            {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </Select>
        </Field>
        <Field label="Nome da página" htmlFor="sp-name" hint="Ex.: Condições gerais — Residencial">
          <Input id="sp-name" name="name" required maxLength={120} />
        </Field>
      </div>
      <Field label="Endereço da página no site da seguradora" htmlFor="sp-url" hint="A página que lista os PDFs (atuais e anteriores). Na primeira leitura nada é baixado: a lista atual vira a referência.">
        <Input id="sp-url" name="url" type="url" required placeholder="https://www.seguradora.com.br/condicoes-gerais" />
      </Field>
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

export function RuleForm({ pageId, documents }: { pageId: string; documents: Array<{ id: string; title: string }> }) {
  if (!documents.length) return <p className="text-sm text-muted">Cadastre primeiro o documento desta seguradora na Biblioteca (Enviar documento).</p>;
  return (
    <ActionForm action={addRuleAction.bind(null, pageId)} submitLabel="Salvar regra" resetOnSuccess>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Documento" htmlFor="rule-doc">
          <Select id="rule-doc" name="documentId" required defaultValue="">
            <option value="" disabled>Escolha…</option>
            {documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </Select>
        </Field>
        <Field label="O texto do link ou o nome do arquivo contém" htmlFor="rule-filter" hint="Ex.: condições gerais auto · essencial. Sem diferença de acentos ou maiúsculas.">
          <Input id="rule-filter" name="linkFilter" required minLength={3} maxLength={120} />
        </Field>
      </div>
    </ActionForm>
  );
}

export function RemoveRuleButton({ ruleId, pageId }: { ruleId: string; pageId: string }) {
  return <ActionForm action={removeRuleAction.bind(null, ruleId, pageId)} submitLabel="Remover" variant="ghost" className="flex flex-col gap-2" confirmMessage="Remover esta regra? Os PDFs já baixados continuam na biblioteca." />;
}

export function ImportLinkForm({ linkId, pageId, documents, label = "Baixar como nova versão" }: { linkId: string; pageId: string; documents: Array<{ id: string; title: string }>; label?: string }) {
  if (!documents.length) return null;
  return (
    <ActionForm action={importSourceLinkAction.bind(null, linkId, pageId)} submitLabel={label} pendingLabel="Baixando…" variant="secondary" className="flex flex-wrap items-end gap-2">
      <Select name="documentId" aria-label="Documento" required defaultValue={documents.length === 1 ? documents[0].id : ""} className="max-w-64">
        <option value="" disabled>Documento…</option>
        {documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
      </Select>
    </ActionForm>
  );
}

export function IgnoreLinkButton({ linkId, pageId }: { linkId: string; pageId: string }) {
  return <ActionForm action={ignoreSourceLinkAction.bind(null, linkId, pageId)} submitLabel="Ignorar" variant="ghost" className="flex flex-col gap-2" />;
}
