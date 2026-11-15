import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractPdfLinks, filenameFromUrl, isBlockedAddress, looksLikePdf, safeFetch, UrlRejectedError, validatePublicUrl } from "../src/safe-fetch";

describe("endereços bloqueados (SSRF)", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.10", "169.254.169.254", "100.64.0.1",
    "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1",
    "::ffff:10.0.0.1", "64:ff9b::7f00:1", "não-é-ip",
  ])("%s é bloqueado", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(["8.8.8.8", "200.147.67.142", "172.32.0.1", "2804:14c::1", "2606:4700:4700::1111"])("%s é público", (ip) =>
    expect(isBlockedAddress(ip)).toBe(false),
  );

  it.each([
    ["file:///etc/passwd", /http/],
    ["ftp://site.com/a.pdf", /http/],
    ["https://usuario:senha@site.com/a.pdf", /usuário ou senha/],
    ["https://site.com:8443/a.pdf", /portas padrão/],
    ["http://localhost/a.pdf", /internos/],
    ["http://intranet.local/a.pdf", /internos/],
    ["http://127.0.0.1/a.pdf", /internos ou reservados/],
    ["http://[::1]/a.pdf", /internos ou reservados/],
    ["http://169.254.169.254/latest/meta-data", /internos ou reservados/],
    ["http://0x7f000001/a.pdf", /internos ou reservados/], // 127.0.0.1 disfarçado em hexadecimal
    ["http://2130706433/a.pdf", /internos ou reservados/], // 127.0.0.1 disfarçado em número
    ["não é endereço", /inválido/],
  ])("recusa %s", (url, message) => {
    expect(() => validatePublicUrl(url)).toThrow(message);
  });

  it("aceita endereço público comum", () => {
    expect(validatePublicUrl("https://www.seguradora.com.br/condicoes/cg.pdf").hostname).toBe("www.seguradora.com.br");
  });
});

describe("download seguro (servidor de teste local)", () => {
  let server: http.Server;
  let base = "";
  const allow = { testAllowedHosts: ["127.0.0.1"], maxBytes: 1024 * 1024, timeoutMs: 3000 };
  const pdf = Buffer.from("%PDF-1.4\n% teste\n");

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/cg.pdf") return res.writeHead(200, { "content-type": "application/pdf" }).end(pdf);
      if (req.url === "/redir") return res.writeHead(302, { location: "/cg.pdf" }).end();
      if (req.url === "/redir-interno") return res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" }).end();
      if (req.url === "/loop") return res.writeHead(302, { location: "/loop" }).end();
      if (req.url === "/grande") return res.writeHead(200, { "content-type": "application/pdf" }).end(Buffer.alloc(2 * 1024 * 1024));
      if (req.url === "/lento") return setTimeout(() => res.end(pdf), 5000);
      if (req.url === "/pagina") {
        return res
          .writeHead(200, { "content-type": "text/html" })
          .end('<a href="docs/cg.pdf">Condições <b>Gerais</b></a> <a href="/outro.html">x</a> <a href="https://x.com/ce.PDF?v=2">CE</a> <a href="javascript:alert(1).pdf">mal</a>');
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("baixa um PDF e segue redirecionamento", async () => {
    const r = await safeFetch(`${base}/redir`, allow);
    expect(r.finalUrl).toBe(`${base}/cg.pdf`);
    expect(r.redirects).toHaveLength(1);
    expect(looksLikePdf(r.bytes)).toBe(true);
    expect(r.contentType).toBe("application/pdf");
  });

  it("bloqueia redirecionamento para endereço interno, mesmo partindo de site permitido", async () => {
    await expect(safeFetch(`${base}/redir-interno`, allow)).rejects.toThrow(/internos ou reservados/);
  });

  it("sem liberação de teste, o próprio servidor local é bloqueado", async () => {
    await expect(safeFetch(`${base}/cg.pdf`, { maxBytes: 1024 * 1024 })).rejects.toBeInstanceOf(UrlRejectedError);
  });

  it("limita redirecionamentos, tamanho e tempo", async () => {
    await expect(safeFetch(`${base}/loop`, allow)).rejects.toThrow(/Redirecionamentos demais/);
    await expect(safeFetch(`${base}/grande`, allow)).rejects.toThrow(/limite de 1 MB/);
    await expect(safeFetch(`${base}/lento`, { ...allow, timeoutMs: 500 })).rejects.toThrow(/demorou demais/);
    await expect(safeFetch(`${base}/nao-existe`, allow)).rejects.toThrow(/código 404/);
  });

  it("acha os links de PDF numa página, com o texto do link", async () => {
    const r = await safeFetch(`${base}/pagina`, allow);
    const links = extractPdfLinks(Buffer.from(r.bytes).toString("utf8"), r.finalUrl);
    expect(links).toEqual([
      { url: `${base}/docs/cg.pdf`, text: "Condições Gerais" },
      { url: "https://x.com/ce.PDF?v=2", text: "CE" },
    ]);
  });

  it("nome de arquivo a partir do endereço", () => {
    expect(filenameFromUrl("https://s.com/a/Condi%C3%A7%C3%B5es%20Gerais.pdf?x=1")).toBe("Condições Gerais.pdf");
    expect(filenameFromUrl("https://s.com/download?id=3")).toBe("download.pdf");
  });
});
