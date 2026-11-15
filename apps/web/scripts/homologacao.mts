/**
 * Homologação: roda a planilha de perguntas reais no sistema e gera um relatório.
 *
 * Uso (no servidor):
 *   npm run homologacao -- --planilha homologacao/perguntas.csv --email gestor@paluama.com.br
 *   npm run homologacao -- --planilha homologacao/perguntas.csv --email gestor@paluama.com.br --sem-ia
 *   npm run homologacao -- --planilha homologacao/perguntas.csv --email gestor@paluama.com.br --modelo claude-sonnet-5-5
 *
 * Gera, em homologacao/resultados/<data>/: relatorio.html (abrir no navegador) e resultado.csv (abrir no Excel).
 * Com IA, cada pergunta tem custo (aparece no relatório) e o teto mensal das Configurações continua valendo.
 * As consultas ficam no histórico da pessoa indicada em --email.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

if (!process.env.DATABASE_URL) {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

const { values } = parseArgs({
  options: {
    planilha: { type: "string" },
    email: { type: "string" },
    "sem-ia": { type: "boolean", default: false },
    modelo: { type: "string" },
    saida: { type: "string" },
  },
});

const USO = "Uso: npm run homologacao -- --planilha <arquivo.csv> --email <seu e-mail no sistema> [--sem-ia] [--modelo claude-sonnet-5-5]";
if (!values.planilha || !values.email) {
  console.error(USO);
  process.exit(1);
}

// "npm run -w" muda a pasta atual; os caminhos são relativos a onde o comando foi digitado.
const base = process.env.INIT_CWD ?? process.cwd();
const sheet = path.resolve(base, values.planilha);
if (!existsSync(sheet)) {
  console.error(`Planilha não encontrada: ${sheet}`);
  process.exit(1);
}

const { eq } = await import("drizzle-orm");
const { getDb, getPool, users } = await import("@paluama/db");
const { can } = await import("../src/lib/shared/permissions.ts");
const { ANSWER_MODELS } = await import("../src/lib/server/admin-settings.ts");
const { parseQuestions } = await import("../src/lib/server/homologation/questions.ts");
const { runHomologation, summarize } = await import("../src/lib/server/homologation/run.ts");
const { buildHtmlReport, buildResultCsv } = await import("../src/lib/server/homologation/report.ts");
const { getAiSettings } = await import("../src/lib/server/ai/settings.ts");

const withAi = !values["sem-ia"];
try {
  if (values.modelo && !ANSWER_MODELS.some((m) => m.id === values.modelo)) {
    throw new Error(`Modelo desconhecido: ${values.modelo}. Opções: ${ANSWER_MODELS.map((m) => m.id).join(", ")}.`);
  }
  const user = await getDb().query.users.findFirst({ where: eq(users.email, values.email.trim().toLowerCase()) });
  if (!user || user.status !== "ativo") throw new Error(`Usuário ativo não encontrado: ${values.email}`);
  if (!can(user.role, "documents.manage")) throw new Error("A homologação é feita por um administrador ou gestor documental.");

  const { rows, errors } = parseQuestions(readFileSync(sheet, "utf8"));
  if (errors.length) {
    console.error("A planilha tem problemas (nada foi executado):\n- " + errors.join("\n- "));
    process.exitCode = 1;
  } else {
    const model = withAi ? (values.modelo ?? (await getAiSettings()).answerModel) : null;
    console.log(`\n${rows.length} pergunta(s) · ${withAi ? `com IA (${model})` : "sem IA (só a busca, sem custo)"}\n`);
    const startedAt = new Date();
    const results = await runHomologation(rows, {
      user: { id: user.id, role: user.role },
      withAi,
      answerModel: values.modelo,
      onProgress: (done, total, r) => {
        const mark = r.error ? "!" : r.passed == null ? "·" : r.passed ? "✓" : "✗";
        console.log(`${mark} ${done}/${total}  [${r.row.id}] ${r.row.question.slice(0, 70)}${r.error ? `  — ${r.error}` : ""}`);
      },
    });
    const summary = summarize(results);
    const stamp = startedAt.toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).replace(/[: ]/g, "-").slice(0, 16);
    const outDir = path.resolve(base, values.saida ?? path.join("homologacao", "resultados", `${stamp}-${withAi ? "com-ia" : "sem-ia"}`));
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "relatorio.html"), buildHtmlReport(results, summary, { startedAt, withAi, model, file: path.basename(sheet) }));
    writeFileSync(path.join(outDir, "resultado.csv"), buildResultCsv(results));
    console.log(`\nPassaram na conferência automática: ${summary.passed} de ${summary.passed + summary.failed}`);
    if (summary.documentChecked) console.log(`Documento certo encontrado: ${summary.documentHits} de ${summary.documentChecked}`);
    if (summary.pageChecked) console.log(`Página certa encontrada: ${summary.pageHits} de ${summary.pageChecked}`);
    console.log(`Tempo médio: ${summary.avgSeconds.toFixed(1)} s · Custo total: US$ ${summary.totalCostUsd.toFixed(4)}`);
    console.log(`\nRelatório: ${path.join(outDir, "relatorio.html")}\nPlanilha:  ${path.join(outDir, "resultado.csv")}\n`);
  }
} catch (error) {
  console.error("Não foi possível rodar a homologação:", (error as Error).message);
  process.exitCode = 1;
} finally {
  await getPool().end();
}
