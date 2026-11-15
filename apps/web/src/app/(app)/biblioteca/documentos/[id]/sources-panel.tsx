"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge } from "@/components/ui";
import { checkSourceAction, toggleSourceAction } from "../../actions";

interface Source {
  id: string;
  url: string;
  active: boolean;
  lastCheckedAt: string | null;
  lastStatus: "igual" | "alterado" | "erro" | null;
  lastError: string | null;
  changeDetectedAt: string | null;
}

const STATUS = {
  igual: { label: "Sem alteração", color: "green" },
  alterado: { label: "Mudou na origem", color: "red" },
  erro: { label: "Erro na verificação", color: "amber" },
} as const;

const fmt = (d: string | null) =>
  d ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(d)) : "nunca";

export function SourcesPanel({ documentId, sources }: { documentId: string; sources: Source[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {sources.map((s) => (
        <li key={s.id} className="rounded-md border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a href={s.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-brand-700 hover:underline">{s.url}</a>
            <div className="flex gap-1.5">
              {s.lastStatus ? <Badge color={STATUS[s.lastStatus].color}>{STATUS[s.lastStatus].label}</Badge> : <Badge color="gray">Ainda não verificado</Badge>}
              {!s.active ? <Badge color="gray">Pausado</Badge> : null}
            </div>
          </div>
          <p className="mt-1 text-xs text-muted">Última verificação: {fmt(s.lastCheckedAt)}</p>
          {s.lastStatus === "alterado" ? (
            <div className="mt-2">
              <Alert tone="warning">
                O arquivo publicado neste endereço é diferente das versões da biblioteca (desde {fmt(s.changeDetectedAt)}). Se for uma
                atualização, envie uma nova versão importando por este endereço. Nada foi alterado automaticamente.
              </Alert>
            </div>
          ) : null}
          {s.lastStatus === "erro" && s.lastError ? <p className="mt-1 text-xs text-amber-800">{s.lastError}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <ActionForm action={checkSourceAction.bind(null, s.id, documentId)} submitLabel="Verificar agora" pendingLabel="Verificando…" variant="secondary" className="flex flex-col gap-2" />
            <ActionForm action={toggleSourceAction.bind(null, s.id, documentId, !s.active)} submitLabel={s.active ? "Pausar monitoramento" : "Reativar monitoramento"} variant="ghost" className="flex flex-col gap-2" />
          </div>
        </li>
      ))}
    </ul>
  );
}
