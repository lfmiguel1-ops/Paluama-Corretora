"use client";

import { useRef, useState } from "react";
import { AnswerActions } from "@/components/answer/answer-actions";
import { Answer, SourceList } from "@/components/answer/answer-view";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import type { ConsultOptions } from "@/lib/server/ai/options";
import type { ConsultEvent, SourceView } from "@/lib/server/ai/consult";
import { reuseTeamAnswerAction, saveFeedbackAction } from "./consulta-actions";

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
  reused?: { fromMessageId: string; answeredAt: string };
}

type Suggestion = { messageId: string; question: string; answeredAt: string; similarity: number };

export interface ConsultaInitial {
  question: string;
  lineId: string;
  insurerIds: string[];
  productId: string | null;
  mode: Mode;
  includeHistorical: boolean;
  referenceDate: string | null;
}

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

const EXAMPLES = [
  "Quais seguradoras possuem cobertura para danos elétricos e quais são as principais exclusões?",
  "Existe cobertura para equipamentos portáteis fora do estabelecimento?",
  "Quais franquias ou participações obrigatórias estão previstas?",
];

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

export function Consulta({ options, disclaimer, initial }: { options: ConsultOptions; disclaimer: string; initial?: ConsultaInitial | null }) {
  const firstLine = options.lines.find((l) => l.documentCount > 0)?.id ?? options.lines[0]?.id ?? "";
  const [lineId, setLineId] = useState(initial?.lineId ?? firstLine);
  const [insurerIds, setInsurerIds] = useState<string[]>(initial?.insurerIds ?? []);
  const [productId, setProductId] = useState(initial?.productId ?? "");
  const [mode, setMode] = useState<Mode>(initial?.mode ?? "todas");
  const [includeHistorical, setIncludeHistorical] = useState(initial?.includeHistorical ?? false);
  const [referenceDate, setReferenceDate] = useState(initial?.referenceDate ?? "");
  const [question, setQuestion] = useState(initial?.question ?? "");
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const insurers = options.insurersByLine[lineId] ?? [];
  const products = (options.productsByLine[lineId] ?? []).filter((p) => insurerIds.length === 1 && p.insurerId === insurerIds[0]);
  const line = options.lines.find((l) => l.id === lineId);

  function toggleInsurer(id: string) {
    setInsurerIds((cur) => (mode === "uma" ? [id] : cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    setProductId("");
  }

  async function openSuggestion(s: Suggestion) {
    setError(null);
    setRunning(true);
    const r = await reuseTeamAnswerAction(s.messageId);
    setRunning(false);
    if (!r.ok) return setError(r.error);
    setSuggestions(null);
    setSubmittedQuestion(r.question);
    setResult(r.result);
  }

  async function submit(event: React.FormEvent | null, force = false) {
    event?.preventDefault();
    setError(null);
    setSuggestions(null);
    if (question.trim().length < 5) return setError("Escreva a pergunta.");
    if (mode === "comparar" && insurerIds.length === 1) return setError("Para comparar, marque duas ou mais seguradoras (ou nenhuma, para comparar todas).");
    if (mode === "uma" && insurerIds.length !== 1) return setError("Marque a seguradora a consultar.");
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setSubmittedQuestion(question);
    setResult(null);
    setStreamText("");
    setStatus("Iniciando…");
    // Só a mensagem final ("fim") traz a resposta conferida (referências validadas e avisos).
    let finished = false;
    try {
      const response = await fetch("/api/consultas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, lineId, insurerIds, productId: productId || null, mode, includeHistorical: referenceDate ? false : includeHistorical, referenceDate: referenceDate || null, force }),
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
          } else if (ev.type === "sugestoes") {
            finished = true;
            setSuggestions(ev.items);
          } else if (ev.type === "fim") {
            finished = true;
            setResult({ messageId: ev.messageId, status: ev.status, text: ev.text, sources: ev.sources, warnings: ev.warnings, insurersWithoutDocuments: ev.insurersWithoutDocuments, reused: ev.reused });
          } else if (ev.type === "erro") {
            finished = true;
            setError(ev.message);
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      // Se outra pergunta já começou, esta não mexe mais na tela.
      if (abortRef.current === controller) {
        if (!finished) {
          // Conexão caiu no meio: o texto parcial NÃO foi conferido e é descartado.
          setStreamText("");
          setError((cur) => cur ?? "A resposta foi interrompida antes de ser conferida e foi descartada. Faça a pergunta novamente.");
        }
        setRunning(false);
        setStatus(null);
      }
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
        <Field
          label="Data da contratação ou renovação da apólice (opcional)"
          htmlFor="data-contratacao"
          hint="Preencha para consultar as condições gerais vigentes naquela data (ex.: sinistro de apólice antiga). Em branco = versões atuais."
        >
          <Input id="data-contratacao" type="date" value={referenceDate} min="1990-01-01" max="2100-12-31" onChange={(e) => setReferenceDate(e.target.value)} className="max-w-48" />
        </Field>
        {referenceDate ? null : (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={includeHistorical} onChange={(e) => setIncludeHistorical(e.target.checked)} className="size-4" />
            Incluir versões históricas (antigas) na pesquisa
          </label>
        )}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={running}>{running ? "Pesquisando…" : "Pesquisar"}</Button>
          {running ? <Button type="button" variant="secondary" onClick={() => abortRef.current?.abort()}>Parar</Button> : null}
        </div>
      </form>

      <section aria-live="polite" className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="text-base font-semibold">Resposta {line ? <span className="font-normal text-muted">· {line.name}</span> : null}</h2>
        {suggestions ? (
          <div className="flex flex-col gap-3 rounded-md border border-brand-700/30 bg-brand-50 p-4 text-sm">
            <p className="font-medium text-brand-900">A equipe já fez pergunta(s) parecida(s) neste mesmo escopo, com a biblioteca igual. Ver uma delas não tem custo:</p>
            <ul className="flex flex-col gap-2">
              {suggestions.map((s) => (
                <li key={s.messageId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{s.question}</p>
                    <p className="text-xs text-muted">Respondida em {fmtDateTime(s.answeredAt)}</p>
                  </div>
                  <Button type="button" variant="secondary" className="min-h-8 px-3 text-xs" disabled={running} onClick={() => openSuggestion(s)}>
                    Ver esta resposta
                  </Button>
                </li>
              ))}
            </ul>
            <div>
              <Button type="button" disabled={running} onClick={() => submit(null, true)}>Perguntar à IA mesmo assim</Button>
            </div>
          </div>
        ) : null}
        {!running && !result && !streamText && !suggestions ? (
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
        {result?.reused ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-green-700/30 bg-green-50 p-3 text-sm text-green-900">
            <span>
              Resposta reaproveitada de uma consulta da equipe em {fmtDateTime(result.reused.answeredAt)}, com os mesmos documentos aprovados. Sem custo de IA.
            </span>
            <Button type="button" variant="secondary" className="min-h-8 px-3 text-xs" disabled={running} onClick={() => submit(null, true)}>
              Perguntar de novo à IA
            </Button>
          </div>
        ) : null}
        {result?.insurersWithoutDocuments.length ? (
          <Alert tone="warning">Sem documentos aprovados para análise: {result.insurersWithoutDocuments.join(", ")}. A comparação não as inclui.</Alert>
        ) : null}
        {!result && streamText ? (
          <p className="text-xs font-medium text-amber-800">Resposta em elaboração: as referências são conferidas ao final.</p>
        ) : null}
        {(result?.text ?? streamText) ? <Answer text={result?.text ?? streamText} /> : null}
        {result?.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
        {result?.sources.length ? <SourceList sources={result.sources} /> : null}
        {result && result.status !== "erro" ? (
          <AnswerActions messageId={result.messageId} question={submittedQuestion} text={result.text} sources={result.sources} />
        ) : null}
        {result && result.status !== "sem_ia" ? <p className="text-xs text-muted">{disclaimer}</p> : null}
        {result && (result.status === "concluida" || result.status === "sem_evidencia") ? <Feedback messageId={result.messageId} /> : null}
      </section>
    </div>
  );
}
