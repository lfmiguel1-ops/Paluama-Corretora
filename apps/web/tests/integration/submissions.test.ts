import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { auditLogs, documentVersions, getDb } from "@paluama/db";
import { saveInsurer, saveLine } from "@/lib/server/library/catalog";
import { submitPdf, SUBMISSIONS_PER_DAY } from "@/lib/server/library/submissions";
import { createActiveUser, seedAdmin } from "../helpers";
import { fixtureFile } from "../library-fixtures";
import { sentEmails } from "../setup";

describe("funcionário anexa PDF", () => {
  it("é lido e organizado em seguradora › ramo › produto; coordenadores avisados", async () => {
    const admin = await seedAdmin();
    const lineId = await saveLine({ name: "Residencial" }, admin);
    await saveInsurer({ name: "Seguradora Alfa" }, admin);
    const func = await createActiveUser(admin, { role: "funcionario", email: "func@paluama.com.br", name: "Fulana" });
    const actor = { id: func.id, role: "funcionario" };
    sentEmails.length = 0; // descarta o convite

    const r = await submitPdf({ insurerName: "Seguradora Alfa", lineId, productName: "Habitual", notes: "recebido do comercial" }, await fixtureFile("digital.pdf"), actor);
    expect(r.documentTitle).toBe("Condições gerais — Habitual");
    const [v] = await getDb().select().from(documentVersions).where(eq(documentVersions.id, r.versionId));
    expect(v).toMatchObject({ approvalStatus: "aguardando_revisao", uploadedBy: func.id, preApprovedBy: null, sourceType: "upload" });
    expect(v.notes).toContain("recebido do comercial");
    expect(sentEmails.map((m) => m.to)).toEqual(["admin@paluama.com.br"]);
    expect(sentEmails[0].text).toContain("Fulana anexou um PDF");
    expect(sentEmails[0].text).toContain(`/biblioteca/versoes/${r.versionId}`);

    // Sem produto: vai para o produto com o nome do ramo.
    const second = await submitPdf({ insurerName: "Seguradora Alfa", lineId }, await fixtureFile("digitalizado.pdf"), actor);
    expect(second.documentTitle).toBe("Condições gerais — Residencial");

    await expect(submitPdf({ insurerName: "Seguradora Alfa", lineId }, await fixtureFile("digital.pdf"), actor)).rejects.toThrow("já está na biblioteca");
    await expect(submitPdf({ insurerName: "Seguradora Alfa", lineId }, await fixtureFile("nao-e-pdf.pdf"), actor)).rejects.toThrow("não é um PDF válido");
    await expect(submitPdf({ insurerName: "", lineId }, await fixtureFile("ilegivel.pdf"), actor)).rejects.toThrow("Informe o nome da seguradora");
  });

  it("ramo em branco: identificado pelo nome do arquivo; se não der, pede o ramo", async () => {
    const admin = await seedAdmin();
    const file = await fixtureFile("digital.pdf");
    const r = await submitPdf({ insurerName: "Seguradora Alfa", lineId: "" }, { ...file, name: "CG-Automovel-Classico-2026.pdf" }, admin);
    expect(r.documentTitle).toBe("Condições gerais — Automóvel"); // ramo padrão cadastrado na hora; produto = nome do ramo
    await expect(submitPdf({ insurerName: "Seguradora Alfa" }, { ...(await fixtureFile("digitalizado.pdf")), name: "documento.pdf" }, admin)).rejects.toThrow(
      "Não consegui identificar o ramo",
    );
  });

  it("limite diário de envios por pessoa", async () => {
    const admin = await seedAdmin();
    const lineId = await saveLine({ name: "Residencial" }, admin);
    await saveInsurer({ name: "Seguradora Alfa" }, admin);
    await getDb().insert(auditLogs).values(Array.from({ length: SUBMISSIONS_PER_DAY }, () => ({ action: "document.submit", actorUserId: admin.id })));
    await expect(submitPdf({ insurerName: "Seguradora Alfa", lineId }, await fixtureFile("digital.pdf"), admin)).rejects.toThrow("Limite de 20 envios");
  });

  it("perfil sem permissão é recusado", async () => {
    await seedAdmin();
    await expect(submitPdf({ insurerName: "x", lineId: "y" }, { name: "a.pdf", bytes: new Uint8Array() }, { id: "00000000-0000-4000-8000-000000000000", role: "desconhecido" })).rejects.toThrow("permissão");
  });
});
