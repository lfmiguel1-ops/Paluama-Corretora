"use client";

import { useState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { answerAsPlainText, type AnswerSourceView } from "@/lib/shared/answer-format";
import { emailAnswerAction, revokeShareAction, shareAnswerAction } from "@/app/(app)/respostas-actions";

type Panel = null | "email" | "link";

/**
 * Ações sobre uma resposta: copiar (com fontes), enviar por e-mail (com confirmação),
 * link interno (só funcionários logados) e versão para imprimir/salvar em PDF.
 */
export function AnswerActions({
  messageId,
  question,
  text,
  sources,
  initialShareId = null,
  showPrintLink = true,
}: {
  messageId: string;
  question: string;
  text: string;
  sources: AnswerSourceView[];
  initialShareId?: string | null;
  showPrintLink?: boolean;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [shareId, setShareId] = useState<string | null>(initialShareId);
  const [email, setEmail] = useState({ recipients: "", subject: `Consulta: ${question.slice(0, 120)}`, note: "" });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const shareUrl = shareId && typeof window !== "undefined" ? `${window.location.origin}/compartilhado/${shareId}` : "";

  async function copy() {
    const plain = answerAsPlainText({ question, text, sources, createdAt: new Date() });
    try {
      await navigator.clipboard.writeText(plain);
      setNotice({ tone: "success", text: "Resposta copiada com as fontes e o aviso de IA." });
    } catch {
      setNotice({ tone: "error", text: "O navegador não permitiu copiar. Selecione o texto e use Ctrl+C." });
    }
  }

  async function createLink() {
    setBusy(true);
    const r = await shareAnswerAction(messageId);
    setBusy(false);
    if (!r.ok) return setNotice({ tone: "error", text: r.error });
    setShareId(r.shareId);
    setPanel("link");
    setNotice(null);
  }

  async function revoke() {
    if (!shareId || !window.confirm("Desativar o link? Quem tiver o endereço não conseguirá mais abrir.")) return;
    setBusy(true);
    const r = await revokeShareAction(shareId);
    setBusy(false);
    if (!r.ok) return setNotice({ tone: "error", text: r.error });
    setShareId(null);
    setPanel(null);
    setNotice({ tone: "success", text: "Link desativado." });
  }

  async function sendEmail() {
    setBusy(true);
    const r = await emailAnswerAction(messageId, email);
    setBusy(false);
    setConfirming(false);
    if (!r.ok) return setNotice({ tone: "error", text: r.error });
    setPanel(null);
    setNotice({ tone: "success", text: `E-mail enviado para ${r.sentTo.join(", ")}.` });
  }

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-3 print:hidden">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" className="min-h-9 text-xs" onClick={copy}>Copiar resposta</Button>
        <Button type="button" variant="secondary" className="min-h-9 text-xs" onClick={() => { setPanel(panel === "email" ? null : "email"); setConfirming(false); setNotice(null); }}>
          Enviar por e-mail
        </Button>
        <Button type="button" variant="secondary" className="min-h-9 text-xs" disabled={busy} onClick={() => (shareId ? setPanel(panel === "link" ? null : "link") : createLink())}>
          Compartilhar link interno
        </Button>
        {showPrintLink ? (
          <a href={`/historico/${messageId}`} className="inline-flex min-h-9 items-center rounded-md border border-border px-4 text-xs font-medium hover:bg-brand-50">
            Abrir para imprimir / PDF
          </a>
        ) : (
          <Button type="button" variant="secondary" className="min-h-9 text-xs" onClick={() => window.print()}>Imprimir / salvar em PDF</Button>
        )}
      </div>

      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      {panel === "link" && shareId ? (
        <div className="rounded-md border border-border bg-background p-3 text-sm">
          <p className="mb-2">Link interno (só abre para funcionários logados na Central):</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="max-w-full overflow-x-auto rounded bg-surface px-2 py-1 text-xs">{shareUrl}</code>
            <Button type="button" variant="secondary" className="min-h-8 text-xs" onClick={async () => { await navigator.clipboard.writeText(shareUrl); setNotice({ tone: "success", text: "Link copiado." }); }}>
              Copiar link
            </Button>
            <Button type="button" variant="ghost" className="min-h-8 text-xs" disabled={busy} onClick={revoke}>Desativar link</Button>
          </div>
        </div>
      ) : null}

      {panel === "email" ? (
        <div className="flex flex-col gap-3 rounded-md border border-border bg-background p-4">
          {!confirming ? (
            <>
              <Field label="Destinatários" htmlFor={`em-to-${messageId}`} hint="Até 5 e-mails, separados por vírgula.">
                <Input id={`em-to-${messageId}`} value={email.recipients} onChange={(e) => setEmail({ ...email, recipients: e.target.value })} placeholder="nome@empresa.com.br" />
              </Field>
              <Field label="Assunto" htmlFor={`em-subject-${messageId}`}>
                <Input id={`em-subject-${messageId}`} value={email.subject} maxLength={200} onChange={(e) => setEmail({ ...email, subject: e.target.value })} />
              </Field>
              <Field label="Mensagem (opcional)" htmlFor={`em-note-${messageId}`}>
                <textarea id={`em-note-${messageId}`} rows={3} maxLength={2000} value={email.note} onChange={(e) => setEmail({ ...email, note: e.target.value })} className="w-full rounded-md border border-border bg-surface p-2 text-sm" />
              </Field>
              <p className="text-xs text-muted">O e-mail leva a pergunta, a resposta, as fontes e o aviso de que o conteúdo foi gerado por IA.</p>
              <div>
                <Button type="button" onClick={() => { if (!email.recipients.trim()) return setNotice({ tone: "error", text: "Informe ao menos um destinatário." }); setNotice(null); setConfirming(true); }}>
                  Revisar envio
                </Button>
              </div>
            </>
          ) : (
            <>
              <Alert tone="warning">
                Confirmar o envio desta resposta para <strong>{email.recipients}</strong>, com o assunto “{email.subject}”?
              </Alert>
              <div className="flex gap-2">
                <Button type="button" disabled={busy} onClick={sendEmail}>{busy ? "Enviando…" : "Confirmar envio"}</Button>
                <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>Voltar</Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
