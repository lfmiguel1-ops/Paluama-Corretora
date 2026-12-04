import { mkdir } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { documents, documentVersions, getDb, getPool, insuranceLines, insurers, users } from "@paluama/db";
import { alertIfUnhealthy, checkHealth, resetHealthAlertForTests } from "../src/health";
import { setMailSinkForTests, type CoreMail } from "../src/mailer";
import { stopBoss } from "../src/queue";
import { storageRoot } from "../src/storage";

const mails: CoreMail[] = [];
let documentId = "";

beforeEach(async () => {
  await mkdir(storageRoot(), { recursive: true });
  const db = getDb();
  await db.execute(sql`TRUNCATE users, insurers, insurance_lines, documents, document_versions RESTART IDENTITY CASCADE`);
  mails.length = 0;
  resetHealthAlertForTests();
  setMailSinkForTests((m) => {
    mails.push(m);
  });
  await db.insert(users).values([
    { name: "Admin", email: "admin@paluama.com.br", role: "administrador", status: "ativo" },
    { name: "Gestora", email: "gestora@paluama.com.br", role: "gestor_documental", status: "ativo" },
  ]);
  const [insurer] = await db.insert(insurers).values({ name: "Seguradora X" }).returning();
  const [line] = await db.insert(insuranceLines).values({ name: "Auto" }).returning();
  const [doc] = await db.insert(documents).values({ insurerId: insurer.id, lineId: line.id, documentType: "condicoes_gerais", title: "CG" }).returning();
  documentId = doc.id;
});

afterAll(async () => {
  setMailSinkForTests(undefined);
  await stopBoss();
  await getPool().end();
});

const addVersion = (createdAt: Date, sha: string) =>
  getDb().insert(documentVersions).values({ documentId, versionLabel: "v", originalFilename: "a.pdf", sha256: sha, fileSize: 1, storageKey: `originais/aa/${sha}.pdf`, createdAt });

describe("saúde do processamento", () => {
  it("documento recém-enviado não é problema; parado há mais de 3 horas é", async () => {
    await addVersion(new Date(), "a".repeat(64));
    expect(await checkHealth(new Date(), { diskAlertPercent: 101 })).toMatchObject({ ok: true, problems: [] });
    await addVersion(new Date(Date.now() - 4 * 60 * 60 * 1000), "b".repeat(64));
    const r = await checkHealth(new Date(), { diskAlertPercent: 101 });
    expect(r.ok).toBe(false);
    expect(r.stuckVersions).toBe(1);
    expect(r.problems[0]).toContain("fila parece parada");
    expect(r.diskUsedPercent).not.toBeNull();
  });

  it("avisa quando o disco dos PDFs passa do limite", async () => {
    const r = await checkHealth(new Date(), { diskAlertPercent: 0 });
    expect(r.problems.some((p) => p.includes("disco dos PDFs"))).toBe(true);
  });

  it("avisa só os administradores, no máximo uma vez por dia", async () => {
    const report = { ok: false, problems: ["Fila parada."], stuckVersions: 1, diskUsedPercent: 10 };
    const now = Date.now();
    expect(await alertIfUnhealthy(report, now)).toBe(true);
    expect(mails.map((m) => m.to)).toEqual(["admin@paluama.com.br"]);
    expect(mails[0].text).toContain("Fila parada.");
    expect(await alertIfUnhealthy(report, now + 60 * 60 * 1000)).toBe(false);
    expect(await alertIfUnhealthy(report, now + 25 * 60 * 60 * 1000)).toBe(true);
    expect(await alertIfUnhealthy({ ...report, ok: true, problems: [] }, now + 50 * 60 * 60 * 1000)).toBe(false);
  });
});
