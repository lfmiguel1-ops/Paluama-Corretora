import { toCsv } from "./csv";
import type { HomologationResult, HomologationSummary } from "./run";

export interface ReportMeta {
  startedAt: Date;
  withAi: boolean;
  model: string | null;
  file: string;
}

const STATUS: Record<string, string> = {
  concluida: "Respondida",
  sem_evidencia: "Não encontrado nos documentos",
  erro: "Erro",
  sem_ia: "IA não configurada",
  trechos: "Trechos encontrados (sem IA)",
  nao_executada: "Não executada",
};

const yesNo = (v: boolean | null | undefined) => (v == null ? "" : v ? "sim" : "não");
const fmtDate = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const sec = (ms: number) => (ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

function sourceText(r: HomologationResult): string {
  return r.sources
    .map((s) => `[${s.label}] ${s.insurerName} — ${s.documentTitle} v${s.versionLabel}, p. ${s.pageStart}${s.pageEnd !== s.pageStart ? `–${s.pageEnd}` : ""}${s.sectionTitle ? ` (${s.sectionTitle})` : ""}`)
    .join("\n");
}

/** Planilha de resultados, com colunas em branco para a avaliação de quem conhece o assunto. */
export function buildResultCsv(results: HomologationResult[]): string {
  const header = [
    "numero", "pergunta", "ramo", "seguradoras", "data_contratacao", "situacao", "passou_conferencia_automatica", "termos_faltando",
    "documento_esperado_citado", "pagina_esperada_citada", "posicao_do_trecho_certo", "tempo_segundos", "custo_usd",
    "modelo", "fontes", "resposta_obtida", "resposta_esperada", "avaliacao_humana (correta/parcial/incorreta)", "comentario", "erro",
  ];
  const rows = results.map((r) => [
    r.row.id,
    r.row.question,
    r.row.lineName,
    r.row.insurerNames.join(" / "),
    r.row.referenceDate ? r.row.referenceDate.split("-").reverse().join("/") : "",
    STATUS[r.status] ?? r.status,
    yesNo(r.passed),
    r.checks?.termsMissing.join(" / ") ?? "",
    yesNo(r.checks?.documentOk),
    yesNo(r.checks?.pageOk),
    r.checks?.firstMatchRank ?? "",
    sec(r.durationMs),
    r.costUsd.toFixed(4).replace(".", ","),
    r.model ?? "",
    sourceText(r),
    r.text,
    r.row.expectedAnswer,
    "",
    "",
    r.error ?? "",
  ]);
  return toCsv([header, ...rows]);
}

/** Escapa e mostra só o negrito do Markdown (**texto**). */
const rich = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function badge(v: boolean | null | undefined, ok = "sim", bad = "não") {
  if (v == null) return `<span class="b n">—</span>`;
  return v ? `<span class="b ok">${ok}</span>` : `<span class="b bad">${bad}</span>`;
}

/** Relatório para abrir no navegador. Todo texto vindo de documentos ou respostas é escapado. */
export function buildHtmlReport(results: HomologationResult[], s: HomologationSummary, meta: ReportMeta): string {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const mode = meta.withAi ? `Com IA (${esc(meta.model ?? "")})` : "Sem IA (só a busca)";
  const cards = results
    .map((r) => {
      const c = r.checks;
      const terms = r.row.mustContain.length
        ? r.row.mustContain.map((t) => (c?.termsFound.includes(t) ? `<span class="b ok">${esc(t)}</span>` : `<span class="b bad">${esc(t)}</span>`)).join(" ")
        : "—";
      const sources = r.sources.length
        ? `<ol class="src">${r.sources
            .map(
              (x) =>
                `<li><strong>[${esc(x.label)}]</strong> ${esc(x.insurerName)} — ${esc(x.documentTitle)} v${esc(x.versionLabel)}, p. ${x.pageStart}${x.pageEnd !== x.pageStart ? `–${x.pageEnd}` : ""}${x.sectionTitle ? ` · ${esc(x.sectionTitle)}` : ""}<details><summary>trecho</summary><p>${esc(x.excerpt)}</p></details></li>`,
            )
            .join("")}</ol>`
        : "<p class='muted'>Nenhuma fonte.</p>";
      return `<section class="card ${r.passed === false ? "fail" : r.passed ? "pass" : ""}">
  <h2>${esc(r.row.id)}. ${esc(r.row.question)}</h2>
  <p class="muted">${esc(r.row.lineName)}${r.row.insurerNames.length ? ` · ${esc(r.row.insurerNames.join(", "))}` : ""} · modo ${esc(r.row.mode)}${r.row.referenceDate ? ` · contratação ${r.row.referenceDate.split("-").reverse().join("/")}` : ""} · ${esc(STATUS[r.status] ?? r.status)} · ${sec(r.durationMs)} s · ${usd(r.costUsd)}</p>
  ${r.error ? `<p class="err">${esc(r.error)}</p>` : ""}
  <table class="chk"><tr><th>Conferência automática</th><td>${badge(r.passed, "passou", "falhou")}</td></tr>
  <tr><th>Situação esperada</th><td>${r.row.expectNoAnswer ? "não encontrado" : "respondida"} ${badge(c?.statusOk)}</td></tr>
  <tr><th>Termos-chave</th><td>${terms}</td></tr>
  <tr><th>Documento esperado</th><td>${r.row.expectedDocument ? `${esc(r.row.expectedDocument)} ${badge(c?.documentOk)}` : "—"}</td></tr>
  <tr><th>Página esperada</th><td>${r.row.expectedPage == null ? "—" : `${r.row.expectedPage} ${badge(c?.pageOk)}`}${c?.firstMatchRank ? ` <span class="muted">(${c.firstMatchRank}º trecho)</span>` : ""}</td></tr></table>
  <div class="cols"><div><h3>Resposta esperada</h3><p class="pre">${esc(r.row.expectedAnswer || "—")}</p></div>
  <div><h3>${meta.withAi ? "Resposta do sistema" : "Trechos mostrados"}</h3>${meta.withAi ? `<p class="pre">${rich(r.text || "—")}</p>` : ""}${sources}</div></div>
  ${r.warnings.length ? `<p class="muted">Avisos: ${esc(r.warnings.join(" "))}</p>` : ""}
</section>`;
    })
    .join("\n");

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Homologação — ${esc(fmtDate(meta.startedAt))}</title>
<style>
:root{--red:#E2001A;--ink:#111;--muted:#666;--line:#ddd;--ok:#0a7a35;--bad:#b00020}
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:#f6f6f6;margin:0;padding:16px}
main{max-width:1100px;margin:auto}h1{color:var(--red);margin:0 0 4px}h2{font-size:16px;margin:0 0 4px}h3{font-size:13px;margin:8px 0 4px;color:var(--muted)}
.muted{color:var(--muted);font-size:13px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin:16px 0}
.stat{background:#fff;border:1px solid var(--line);border-radius:8px;padding:10px}.stat b{display:block;font-size:22px}
.card{background:#fff;border:1px solid var(--line);border-left:4px solid var(--line);border-radius:8px;padding:14px;margin:12px 0}
.card.pass{border-left-color:var(--ok)}.card.fail{border-left-color:var(--bad)}
.b{display:inline-block;border-radius:10px;padding:1px 8px;font-size:12px;margin:1px}.ok{background:#e3f5ea;color:var(--ok)}.bad{background:#fde7ea;color:var(--bad)}.n{background:#eee;color:var(--muted)}
.chk{border-collapse:collapse;font-size:13px;margin:6px 0}.chk th{text-align:left;font-weight:500;color:var(--muted);padding:2px 12px 2px 0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:700px){.cols{grid-template-columns:1fr}}
.pre{white-space:pre-wrap;font-size:14px;margin:0}.src{font-size:13px;padding-left:18px}.src p{white-space:pre-wrap;color:var(--muted)}.err{color:var(--bad)}
</style></head><body><main>
<h1>Relatório de homologação</h1>
<p class="muted">${esc(fmtDate(meta.startedAt))} · ${mode} · planilha ${esc(meta.file)}</p>
<p class="muted">A conferência automática verifica situação, termos-chave, documento e página. Se a resposta está <strong>correta</strong> é avaliado por quem conhece o assunto, na planilha de resultados.</p>
<div class="grid">
<div class="stat"><span class="muted">Perguntas executadas</span><b>${s.executed} de ${s.total}</b></div>
<div class="stat"><span class="muted">Passaram na conferência</span><b>${s.passed} (${pct(s.passed, s.passed + s.failed)})</b></div>
<div class="stat"><span class="muted">Documento certo encontrado</span><b>${pct(s.documentHits, s.documentChecked)}</b><span class="muted">${s.documentHits} de ${s.documentChecked}</span></div>
<div class="stat"><span class="muted">Página certa encontrada</span><b>${pct(s.pageHits, s.pageChecked)}</b><span class="muted">${s.pageHits} de ${s.pageChecked}</span></div>
<div class="stat"><span class="muted">Tempo médio / máximo</span><b>${s.avgSeconds.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s</b><span class="muted">máx. ${s.maxSeconds.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s</span></div>
<div class="stat"><span class="muted">Custo total / por pergunta</span><b>${usd(s.totalCostUsd)}</b><span class="muted">${usd(s.avgCostUsd)} por pergunta</span></div>
<div class="stat"><span class="muted">Erros</span><b>${s.errors}</b></div>
</div>
${cards}
</main></body></html>
`;
}
