import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/shared/csv";
import { checkPassword } from "@/lib/shared/password-policy";
import { can, PERMISSIONS } from "@/lib/shared/permissions";

describe("matriz de permissões", () => {
  it("administrador tem todas as permissões", () => {
    for (const p of PERMISSIONS) expect(can("administrador", p)).toBe(true);
  });
  it("gestor documental cuida de documentos, mas não de usuários nem configurações", () => {
    expect(can("gestor_documental", "documents.manage")).toBe(true);
    expect(can("gestor_documental", "documents.approve")).toBe(true);
    expect(can("gestor_documental", "users.manage")).toBe(false);
    expect(can("gestor_documental", "settings.manage")).toBe(false);
    expect(can("gestor_documental", "audit.view")).toBe(false);
  });
  it("funcionário consulta e pode anexar PDF (que aguarda o coordenador)", () => {
    expect(PERMISSIONS.filter((p) => can("funcionario", p))).toEqual(["search.use", "documents.submit"]);
  });
  it("perfil desconhecido ou vazio não tem nenhuma permissão", () => {
    expect(can("root", "search.use")).toBe(false);
    expect(can(undefined, "search.use")).toBe(false);
  });
});

describe("regra de senha", () => {
  it.each([
    ["curta1", /12 caracteres/],
    ["somenteletrasaqui", /letras e números/],
    ["123456789012345", /letras e números/],
  ])("recusa %s", (pw, msg) => expect(checkPassword(pw)).toMatch(msg));
  it("aceita frase longa com número", () => expect(checkPassword("minha frase segura 2026")).toBeNull());
  it("aceita acentos", () => expect(checkPassword("ação proteção 1234")).toBeNull());
});

describe("leitor de CSV", () => {
  it("detecta ponto e vírgula e trata aspas, BOM e CRLF", () => {
    const rows = parseCsv('﻿nome;email\r\n"Silva; Pedro";p@x.com\r\n"Diz ""oi""";q@x.com\r\n\r\n');
    expect(rows).toEqual([
      ["nome", "email"],
      ["Silva; Pedro", "p@x.com"],
      ['Diz "oi"', "q@x.com"],
    ]);
  });
  it("usa vírgula quando ela predomina", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});
