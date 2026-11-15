"use client";

import { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { DOCUMENT_TYPE_LABELS, VALIDITY_LABELS } from "@paluama/core/labels";
import { Alert, Badge, Button, Field, Select } from "@/components/ui";
import type { ConsultOptions } from "@/lib/server/ai/options";
import type { ConsultEvent, SourceView } from "@/lib/server/ai/consult";
import { saveFeedbackAction } from "./consulta-actions";

type Mode = "todas" | "comparar" | "uma" | "clausula";

const MODES: Array<{ value: Mode; label: string; hint: string }> = [
  { value: "todas", label: "Todas as seguradoras do ramo", hint: "Pesquisa em todos os documentos aprovados do ramo." },
  { value: "comparar", label: "Comparar seguradoras", hint: "Monta uma tabela comparativa entre as seguradoras marcadas." },
  { value: "uma", label: "Uma seguradora", hint: "Marque a seguradora desejada." },
  { value: "clausula", label: "Esclarecer uma cláusula", hint: "Explica uma cláusula ou condição específica." },
];

interface Result {
  messageId: string;
  status: string;
  text: string;
  sources: SourceView[];
  warnings: string[];
  insurersWithoutDocuments: string[];
}

const EXAMPLES = [
  "Quais seguradoras possuem cobertura para danos elétricos e quais são as principais exclusões?",
  "Existe cobertura para equipamentos portáteis fora do estabelecimento?",
  "Quais franquias ou participações obrigatórias estão previstas?",
];

/** Transforma [T3] em link para a fonte correspondente. */
function linkCitations(text: string) {
  return text.replace(/\[(T\d+)\]/g, "[$1](#fonte-$1)");
}

function Answer({ text }: { text: string }) {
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

function Source({ s }: { s: SourceView }) {
  const pages = s.pageStart === s.pageEnd ? `${s.pageStart}` : `${s.pageStart} a ${s.pageEnd}`;
  const printed = s.printedPageStart && s.printedPageStart !== String(s.pageStart) ? ` (impressa: ${s.printedPageStart})` : "";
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
            {DOCUMENT_TYPE_LABELS[s.documentType as keyof typeof DOCUMENT_TYPE_LABELS] ?? s.documentType}: {s.documentTitle} · versão {s.versionLabel}
          </p>
          <p className="text-xs text-muted">
            Página do PDF {pages}
            {printed}
            {s.sectionTitle ? ` · ${s.sectionTitle}` : " · seção não identificada"}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge color={s.validityStatus === "vigente" ? "green" : s.validityStatus === "historico" ? "gray" : "amber"}>
            {VALIDITY_LABELS[s.validityStatus as keyof typeof VALIDITY_LABELS] ?? s.validityStatus}
          </Badge>
          {s.versionId ? (
            <a
              href={`/api/documentos/versoes/${s.versionId}/arquivo#page=${s.pageStart}`}
              target="_blank"
              rel="noopener"
              className="text-xs text-brand-700 hover:underline"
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

function Feedback({ messageId }: { messageId: string }) {
  const [sent, setSent] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [rating, setRating] = useState<string | null>(null);
  const send = async (value: string) => {
    setRating(value);
    const r = await saveFeedbackAction(messageId, value, comment);
    setSent(r.ok ? "Obrigado! Sua avaliação ajuda a melhorar as respostas." : (r.error ?? "Não foi possível registrar."));
  };
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <p className="text-xs font-medium">Esta resposta foi útil?</p>
      <div className="flex flex-wrap gap-2">
        {[
          ["util", "Útil"],
          ["nao_util", "Não ajudou"],
          ["incorreta", "Está incorreta"],
        ].map(([value, label]) => (
          <Button key={value} type="button" variant={rating === value ? "primary" : "secondary"} className="min-h-8 px-3 text-xs" onClick={() => send(value)}>
            {label}
          </Button>
        ))}
      </div>
      {rating && rating !== "util" ? (
        <div className="flex gap-2">
          <input
            aria-label="Comentário sobre a resposta"
            className="min-h-8 flex-1 rounded-md border border-border px-2 text-xs"
            placeholder="O que estava errado ou faltou? (opcional)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button type="button" variant="secondary" className="min-h-8 px-3 text-xs" onClick={() => send(rating)}>
            Enviar
          </Button>
        </div>
      ) : null}
      {sent ? <p className="text-xs text-muted">{sent}</p> : null}
    </div>
  );
}

export function Consulta({ options, disclaimer }: { options: ConsultOptions; disclaimer: string }) {
  const firstLine = options.lines.find((l) => l.documentCount > 0)?.id ?? options.lines[0]?.id ?? "";
  const [lineId, setLineId] = useState(firstLine);
  const [insurerIds, setInsurerIds] = useState<string[]>([]);
  const [productId, setProductId] = useState("");
  const [mode, setMode] = useState<Mode>("todas");
  const [includeHistorical, setIncludeHistorical] = useState(false);
  const [question, setQuestion] = useState("");
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const insurers = options.insurersByLine[lineId] ?? [];
  const products = (options.productsByLine[lineId] ?? []).filter((p) => insurerIds.length === 1 && p.insurerId === insurerIds[0]);
  const line = options.lines.find((l) => l.id === lineId);

  function toggleInsurer(id: string) {
    setInsurerIds((cur) => (mode === "uma" ? [id] : cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    setProductId("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (question.trim().length < 5) return setError("Escreva a pergunta.");
    if (mode === "comparar" && insurerIds.length === 1) return setError("Para comparar, marque duas ou mais seguradoras (ou nenhuma, para comparar todas).");
    if (mode === "uma" && insurerIds.length !== 1) return setError("Marque a seguradora a consultar.");
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResult(null);
    setStreamText("");
    setStatus("Iniciando…");
    try {
      const response = await fetch("/api/consultas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, lineId, insurerIds, productId: productId || null, mode, includeHistorical }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? "Não foi possível consultar agora.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
          if (!raw.trim()) continue;
          const ev = JSON.parse(raw) as ConsultEvent;
          if (ev.type === "status") setStatus(ev.text);
          else if (ev.type === "texto") {
            setStatus(null);
            setStreamText((t) => t + ev.delta);
          } else if (ev.type === "fim") {
            setResult({ messageId: ev.messageId, status: ev.status, text: ev.text, sources: ev.sources, warnings: ev.warnings, insurersWithoutDocuments: ev.insurersWithoutDocuments });
          } else if (ev.type === "erro") setError(ev.message);
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setRunning(false);
      setStatus(null);
    }
  }

  if (options.lines.length === 0 || options.lines.every((l) => l.documentCount === 0)) {
    return <Alert tone="info">Ainda não há documentos aprovados na biblioteca. Assim que os primeiros forem aprovados, a consulta fica disponível.</Alert>;
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <form onSubmit={submit} className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <Field label="Ramo" htmlFor="ramo">
          <Select id="ramo" value={lineId} onChange={(e) => { setLineId(e.target.value); setInsurerIds([]); setProductId(""); }}>
            {options.lines.map((l) => (
              <option key={l.id} value={l.id} disabled={l.documentCount === 0}>
                {l.name} {l.documentCount === 0 ? "(sem documentos aprovados)" : `(${l.documentCount} documento${l.documentCount > 1 ? "s" : ""})`}
              </option>
            ))}
          </Select>
        </Field>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Tipo de consulta</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {MODES.map((m) => (
              <label key={m.value} className={`cursor-pointer rounded-md border p-2.5 text-sm ${mode === m.value ? "border-brand-700 bg-brand-50" : "border-border"}`}>
                <input type="radio" name="modo" value={m.value} checked={mode === m.value} onChange={() => { setMode(m.value); if (m.value === "uma") setInsurerIds((c) => c.slice(0, 1)); }} className="sr-only" />
                <span className="font-medium">{m.label}</span>
                <span className="block text-xs text-muted">{m.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">
            Seguradoras {mode === "todas" || mode === "clausula" ? "(opcional: nenhuma marcada = todas)" : ""}
          </legend>
          {insurers.length === 0 ? (
            <p className="text-xs text-muted">Nenhuma seguradora com documentos aprovados neste ramo.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {insurers.map((i) => (
                <label key={i.id} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${insurerIds.includes(i.id) ? "border-brand-700 bg-brand-700 text-white" : "border-border"}`}>
                  <input type="checkbox" className="sr-only" checked={insurerIds.includes(i.id)} onChange={() => toggleInsurer(i.id)} />
                  {i.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>

        {products.length ? (
          <Field label="Produto (opcional)" htmlFor="produto">
            <Select id="produto" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">Todos os produtos da seguradora</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        ) : null}

        <Field label="Pergunta" htmlFor="pergunta" hint={`Ex.: ${EXAMPLES[0]}`}>
          <textarea
            id="pergunta"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={4}
            maxLength={2000}
            className="w-full rounded-md border border-border bg-surface p-3 text-sm focus:border-brand-700"
            placeholder="Escreva sua pergunta em linguagem natural"
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }}
          />
        </Field>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={includeHistorical} onChange={(e) => setIncludeHistorical(e.target.checked)} className="size-4" />
          Incluir versões históricas (antigas) na pesquisa
        </label>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={running}>{running ? "Pesquisando…" : "Pesquisar"}</Button>
          {running ? <Button type="button" variant="secondary" onClick={() => abortRef.current?.abort()}>Parar</Button> : null}
        </div>
      </form>

      <section aria-live="polite" className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="text-base font-semibold">Resposta {line ? <span className="font-normal text-muted">· {line.name}</span> : null}</h2>
        {!running && !result && !streamText ? (
          <div className="text-sm text-muted">
            <p>As respostas usam somente documentos aprovados e sempre indicam a fonte (documento, versão e página).</p>
            <p className="mt-3 font-medium text-foreground">Exemplos de perguntas:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {EXAMPLES.map((ex) => (
                <li key={ex}><button type="button" className="text-left text-brand-700 hover:underline" onClick={() => setQuestion(ex)}>{ex}</button></li>
              ))}
            </ul>
          </div>
        ) : null}
        {status ? <p className="animate-pulse text-sm text-muted">{status}</p> : null}
        {result?.insurersWithoutDocuments.length ? (
          <Alert tone="warning">Sem documentos aprovados para análise: {result.insurersWithoutDocuments.join(", ")}. A comparação não as inclui.</Alert>
        ) : null}
        {(result?.text ?? streamText) ? <Answer text={result?.text ?? streamText} /> : null}
        {result?.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
        {result?.sources.length ? (
          <div>
            <h3 className="mb-2 text-sm font-semibold">Fontes consultadas</h3>
            <ol className="flex flex-col gap-2">{result.sources.map((s) => <Source key={s.label} s={s} />)}</ol>
          </div>
        ) : null}
        {result && result.status !== "sem_ia" ? <p className="text-xs text-muted">{disclaimer}</p> : null}
        {result && (result.status === "concluida" || result.status === "sem_evidencia") ? <Feedback messageId={result.messageId} /> : null}
      </section>
    </div>
  );
}
