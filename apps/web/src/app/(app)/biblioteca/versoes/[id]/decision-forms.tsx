"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui";
import { approveAction, rejectAction, reprocessAction, validityAction } from "../../actions";

export function ApproveForm({
  versionId,
  defaults,
  validFromHint,
  otherValidCount,
  label = "Incluir na consulta",
}: {
  versionId: string;
  defaults: { publishedAt: string | null; validFrom: string | null; validUntil: string | null };
  validFromHint?: string;
  otherValidCount: number;
  label?: string;
}) {
  return (
    <ActionForm action={approveAction.bind(null, versionId)} submitLabel={label} pendingLabel="Salvando…">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Situação de vigência" htmlFor="validityStatus" hint="Confirme pelos dados do documento ou da seguradora.">
          <Select id="validityStatus" name="validityStatus" defaultValue="vigente">
            <option value="vigente">Vigente</option>
            <option value="nao_confirmada">Vigência não confirmada</option>
            <option value="historico">Histórico (versão antiga)</option>
          </Select>
        </Field>
        <Field label="Data de publicação" htmlFor="ap-publishedAt">
          <Input id="ap-publishedAt" name="publishedAt" type="date" defaultValue={defaults.publishedAt ?? ""} />
        </Field>
        <Field label="Início de vigência" htmlFor="ap-validFrom" hint={validFromHint}>
          <Input id="ap-validFrom" name="validFrom" type="date" defaultValue={defaults.validFrom ?? ""} />
        </Field>
        <Field label="Fim de vigência" htmlFor="ap-validUntil">
          <Input id="ap-validUntil" name="validUntil" type="date" defaultValue={defaults.validUntil ?? ""} />
        </Field>
      </div>
      {otherValidCount > 0 ? (
        <label className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <input type="checkbox" name="markPreviousHistorical" className="mt-0.5 size-4" />
          <span>
            Este documento tem {otherValidCount} outra(s) versão(ões) marcada(s) como vigente. Marcar essas versões como
            <strong> Histórico</strong> (só se esta versão as substitui). A vigência delas termina no dia anterior ao
            início desta, para a pesquisa pela data da contratação.
          </span>
        </label>
      ) : null}
      <Field label="Comentário (opcional)" htmlFor="ap-comment">
        <Input id="ap-comment" name="comment" maxLength={2000} />
      </Field>
    </ActionForm>
  );
}

export function RejectForm({ versionId }: { versionId: string }) {
  return (
    <ActionForm action={rejectAction.bind(null, versionId)} submitLabel="Remover da consulta" variant="danger" pendingLabel="Removendo…" confirmMessage="Remover esta versão da consulta? Ela continua guardada e pode voltar depois.">
      <Field label="Motivo (opcional)" htmlFor="rj-comment">
        <Input id="rj-comment" name="comment" maxLength={2000} placeholder="Ex.: não é condição geral; arquivo de outra seguradora" />
      </Field>
    </ActionForm>
  );
}

export function ReprocessForm({ versionId }: { versionId: string }) {
  return (
    <ActionForm
      action={reprocessAction.bind(null, versionId)}
      submitLabel="Ler de novo"
      variant="secondary"
      pendingLabel="Solicitando…"
      confirmMessage="Ler este PDF de novo? Ele sai da consulta durante a leitura e volta sozinho se a leitura der certo."
    />
  );
}

export function ValidityForm({
  versionId,
  current,
}: {
  versionId: string;
  current: { validityStatus: string; validFrom: string | null; validUntil: string | null };
}) {
  return (
    <ActionForm action={validityAction.bind(null, versionId)} submitLabel="Atualizar vigência" variant="secondary">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Situação" htmlFor="vg-status">
          <Select id="vg-status" name="validityStatus" defaultValue={current.validityStatus}>
            <option value="vigente">Vigente</option>
            <option value="nao_confirmada">Vigência não confirmada</option>
            <option value="historico">Histórico</option>
          </Select>
        </Field>
        <Field label="Início" htmlFor="vg-from">
          <Input id="vg-from" name="validFrom" type="date" defaultValue={current.validFrom ?? ""} />
        </Field>
        <Field label="Fim" htmlFor="vg-until">
          <Input id="vg-until" name="validUntil" type="date" defaultValue={current.validUntil ?? ""} />
        </Field>
      </div>
      <Field label="Comentário (opcional)" htmlFor="vg-comment">
        <Input id="vg-comment" name="comment" maxLength={2000} />
      </Field>
    </ActionForm>
  );
}
