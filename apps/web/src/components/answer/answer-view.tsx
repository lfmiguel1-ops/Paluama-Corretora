"use client";

/**
 * Exibição de uma resposta da IA (Markdown com citações clicáveis) e das fontes.
 * Usada na consulta, no histórico e no link interno compartilhado.
 */
import { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Badge } from "@/components/ui";
import { documentTypeLabel, pageLabel, validityLabel, type AnswerSourceView } from "@/lib/shared/answer-format";

/** Transforma [T3] em link para a fonte correspondente. */
function linkCitations(text: string) {
  return text.replace(/\[(T\d+)\]/g, "[$1](#fonte-$1)");
}

export function Answer({ text }: { text: string }) {
  const md = useMemo(() => linkCitations(text), [text]);
  return (
    <div className="resposta-ia text-sm leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            href?.startsWith("#fonte-") ? (
              <a href={href} className="mx-0.5 rounded bg-brand-50 px-1 text-xs font-semibold text-brand-700 no-underline hover:bg-brand-100">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => <th className="border border-border bg-background p-2 font-semibold">{children}</th>,
          td: ({ children }) => <td className="border border-border p-2 align-top">{children}</td>,
          h1: ({ children }) => <h3 className="mt-4 mb-2 font-semibold">{children}</h3>,
          h2: ({ children }) => <h3 className="mt-4 mb-2 font-semibold">{children}</h3>,
          h3: ({ children }) => <h4 className="mt-3 mb-1 font-semibold">{children}</h4>,
          p: ({ children }) => <p className="my-2">{children}</p>,
          ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
        }}
      >
        {md}
      </ReactMarkdown>
    </div>
  );
}

function Source({ s }: { s: AnswerSourceView }) {
  return (
    <li id={`fonte-${s.label}`} className="scroll-mt-24 rounded-md border border-border p-3 target:border-brand-700 target:bg-brand-50">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm">
            <span className="mr-2 rounded bg-brand-700 px-1.5 py-0.5 text-xs font-bold text-white">{s.label}</span>
            <strong>{s.insurerName}</strong>
            {s.productNames ? <span className="text-muted"> · {s.productNames}</span> : null}
          </p>
          <p className="mt-1 text-xs text-muted">
            {documentTypeLabel(s.documentType)}: {s.documentTitle} · versão {s.versionLabel}
          </p>
          <p className="text-xs text-muted">
            {pageLabel(s)}
            {s.sectionTitle ? ` · ${s.sectionTitle}` : " · seção não identificada"}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge color={s.validityStatus === "vigente" ? "green" : s.validityStatus === "historico" ? "gray" : "amber"}>
            {validityLabel(s.validityStatus)}
          </Badge>
          {s.versionId ? (
            <a
              href={`/api/documentos/versoes/${s.versionId}/arquivo#page=${s.pageStart}`}
              target="_blank"
              rel="noopener"
              className="text-xs text-brand-700 hover:underline print:hidden"
            >
              Abrir PDF na página {s.pageStart}
            </a>
          ) : null}
        </div>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-brand-700">Ver trecho</summary>
        <p className="mt-2 whitespace-pre-wrap rounded bg-background p-2 text-xs">{s.excerpt}</p>
      </details>
    </li>
  );
}


export function SourceList({ sources }: { sources: AnswerSourceView[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">Fontes consultadas</h3>
      <ol className="flex flex-col gap-2">
        {sources.map((s) => (
          <Source key={s.label} s={s} />
        ))}
      </ol>
    </div>
  );
}
