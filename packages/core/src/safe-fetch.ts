/**
 * Download seguro de endereços públicos (importação de documentos por URL).
 *
 * Proteções contra SSRF (uso do servidor para acessar a rede interna):
 *  - só http/https, portas 80/443, sem usuário/senha no endereço;
 *  - o nome é resolvido no DNS e TODOS os IPs precisam ser públicos (bloqueia rede interna, local,
 *    nuvem/metadados, faixas reservadas, IPv6 local e IPv4 embutido em IPv6);
 *  - a conexão usa exatamente o IP verificado (evita trocas de DNS entre a checagem e a conexão);
 *  - cada redirecionamento é verificado de novo (máximo 3);
 *  - limite de tempo e de tamanho; nada é executado, apenas lido.
 */
import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";

export class UrlRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UrlRejectedError";
  }
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "esta rede"
  ["10.0.0.0", 8], // rede privada
  ["100.64.0.0", 10], // NAT de operadora
  ["127.0.0.0", 8], // o próprio servidor
  ["169.254.0.0", 16], // link-local (inclui metadados de nuvem 169.254.169.254)
  ["172.16.0.0", 12], // rede privada
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16], // rede privada
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservado (inclui 255.255.255.255)
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96], // NAT64
  ["100::", 64],
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // documentação
  ["2002::", 16], // 6to4
  ["fc00::", 7], // rede privada IPv6
  ["fe80::", 10], // link-local IPv6
  ["ff00::", 8], // multicast IPv6
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** Endereço IP proibido (interno, local, reservado)? */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, "ipv4");
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4 embutido em IPv6 (ex.: ::ffff:127.0.0.1) é verificado como IPv4.
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/) ?? lower.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return blocked.check(mapped[1], "ipv4");
    const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const a = parseInt(hexMapped[1], 16);
      const b = parseInt(hexMapped[2], 16);
      return blocked.check(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`, "ipv4");
    }
    return blocked.check(lower, "ipv6");
  }
  return true; // não é IP válido
}

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** SOMENTE para testes automatizados: hosts locais liberados (ex.: servidor de teste em 127.0.0.1). */
  testAllowedHosts?: string[];
  /** Pergunta "mudou?" sem baixar: se o site responder 304, `notModified` volta true e sem conteúdo. */
  ifNoneMatch?: string | null;
  ifModifiedSince?: string | null;
}

export interface SafeFetchResult {
  finalUrl: string;
  redirects: string[];
  contentType: string;
  bytes: Uint8Array;
  /** O site confirmou que o arquivo não mudou (HTTP 304). */
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
}

/** Confere o formato do endereço (sem acessar a rede). */
export function validatePublicUrl(raw: string, testAllowedHosts: string[] = []): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UrlRejectedError("Endereço inválido. Use um endereço completo, começando com https://");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UrlRejectedError("Só são aceitos endereços http:// ou https://.");
  }
  if (url.username || url.password) {
    throw new UrlRejectedError("O endereço não pode conter usuário ou senha. Use apenas páginas públicas.");
  }
  const testHost = testAllowedHosts.includes(url.hostname);
  if (url.port && !["80", "443"].includes(url.port) && !testHost) {
    throw new UrlRejectedError("Só são aceitas as portas padrão (80 e 443).");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new UrlRejectedError("Endereço sem nome de site.");
  if (isIP(host) && isBlockedAddress(host) && !testHost) {
    throw new UrlRejectedError("Endereços internos ou reservados não são permitidos.");
  }
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host) && !testHost) {
    throw new UrlRejectedError("Endereços internos não são permitidos.");
  }
  return url;
}

/** Resolve o nome e exige que TODOS os IPs sejam públicos; devolve o IP a usar na conexão. */
async function resolvePublic(host: string, testAllowed: boolean): Promise<{ address: string; family: 4 | 6 }> {
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare)) return { address: bare, family: isIP(bare) as 4 | 6 };
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dnsLookup(bare, { all: true, verbatim: true });
  } catch {
    throw new UrlRejectedError("O site não foi encontrado (falha na resolução do nome).");
  }
  if (addresses.length === 0) throw new UrlRejectedError("O site não foi encontrado.");
  if (!testAllowed && addresses.some((a) => isBlockedAddress(a.address))) {
    throw new UrlRejectedError("O endereço aponta para a rede interna ou reservada e foi bloqueado.");
  }
  return { address: addresses[0].address, family: addresses[0].family as 4 | 6 };
}

type RequestOpts = Required<Pick<SafeFetchOptions, "maxBytes" | "timeoutMs">> & Pick<SafeFetchOptions, "ifNoneMatch" | "ifModifiedSince">;
interface RawResponse {
  status: number;
  location: string | null;
  contentType: string;
  bytes: Uint8Array;
  etag: string | null;
  lastModified: string | null;
}

/** Valor seguro para cabeçalho (sem quebras de linha). */
const headerValue = (v: string | null | undefined) => (v && !/[\r\n]/.test(v) && v.length < 300 ? v : undefined);

function requestOnce(url: URL, pinned: { address: string; family: 4 | 6 }, opts: RequestOpts) {
  return new Promise<RawResponse>((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: "GET",
        // Conecta exatamente no IP verificado; o nome continua sendo usado no certificado (SNI) e no Host.
        lookup: (_host, options, callback) => {
          if ((options as { all?: boolean }).all) {
            (callback as unknown as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [pinned]);
          } else {
            callback(null, pinned.address, pinned.family);
          }
        },
        headers: {
          "User-Agent": "CentralInteligenciaSeguros/1.0 (importacao de documento publico)",
          Accept: "application/pdf, text/html;q=0.9, */*;q=0.1",
          ...(headerValue(opts.ifNoneMatch) ? { "If-None-Match": headerValue(opts.ifNoneMatch) } : {}),
          ...(headerValue(opts.ifModifiedSince) ? { "If-Modified-Since": headerValue(opts.ifModifiedSince) } : {}),
        },
        timeout: opts.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const etag = typeof res.headers.etag === "string" ? res.headers.etag : null;
        const lastModified = typeof res.headers["last-modified"] === "string" ? res.headers["last-modified"] : null;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, location: res.headers.location ?? null, contentType: "", bytes: new Uint8Array(), etag, lastModified });
          return;
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > opts.maxBytes) {
          res.destroy();
          reject(new UrlRejectedError(`O arquivo passa do limite de ${Math.round(opts.maxBytes / 1024 / 1024)} MB.`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > opts.maxBytes) {
            res.destroy();
            reject(new UrlRejectedError(`O arquivo passa do limite de ${Math.round(opts.maxBytes / 1024 / 1024)} MB.`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          resolve({ status, location: null, contentType: String(res.headers["content-type"] ?? ""), bytes: new Uint8Array(Buffer.concat(chunks)), etag, lastModified }),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new UrlRejectedError("O site demorou demais para responder.")));
    req.on("error", (error) => reject(error instanceof UrlRejectedError ? error : new UrlRejectedError("Não foi possível acessar o endereço.")));
    req.end();
  });
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxRedirects = options.maxRedirects ?? 3;
  const allowed = options.testAllowedHosts ?? [];
  const redirects: string[] = [];
  let current = validatePublicUrl(rawUrl, allowed);
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new UrlRejectedError("O site demorou demais para responder.");
    const pinned = await resolvePublic(current.hostname, allowed.includes(current.hostname));
    const response = await requestOnce(current, pinned, {
      maxBytes: options.maxBytes,
      timeoutMs: remaining,
      ifNoneMatch: options.ifNoneMatch,
      ifModifiedSince: options.ifModifiedSince,
    });
    const meta = { finalUrl: current.toString(), redirects, etag: response.etag, lastModified: response.lastModified };
    if (response.status === 304) return { ...meta, contentType: "", bytes: new Uint8Array(), notModified: true };
    if (response.status >= 300 && response.status < 400) {
      if (!response.location) throw new UrlRejectedError("O site respondeu com um redirecionamento inválido.");
      if (hop === maxRedirects) throw new UrlRejectedError("Redirecionamentos demais.");
      current = validatePublicUrl(new URL(response.location, current).toString(), allowed);
      redirects.push(current.toString());
      continue;
    }
    if (response.status !== 200) {
      throw new UrlRejectedError(`O site respondeu com erro (código ${response.status}). Confira se o endereço é público.`);
    }
    return { ...meta, contentType: response.contentType.toLowerCase(), bytes: response.bytes, notModified: false };
  }
  throw new UrlRejectedError("Redirecionamentos demais.");
}

/** É um PDF? (pelo conteúdo, não só pelo cabeçalho do site) */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 1024)).toString("latin1").includes("%PDF-");
}

/** Links para PDF numa página HTML (para o administrador escolher o que importar). */
export function extractPdfLinks(html: string, baseUrl: string): Array<{ url: string; text: string }> {
  const out = new Map<string, string>();
  const anchor = /<a\b[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchor)) {
    const href = m[2].trim().replace(/&amp;/g, "&");
    let absolute: URL;
    try {
      absolute = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (absolute.protocol !== "http:" && absolute.protocol !== "https:") continue;
    if (!/\.pdf$/i.test(absolute.pathname) && !/\.pdf([?#]|$)/i.test(href)) continue;
    const text = m[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!out.has(absolute.toString())) out.set(absolute.toString(), text || absolute.pathname.split("/").pop() || "");
    if (out.size >= 1000) break;
  }
  return [...out.entries()].map(([url, text]) => ({ url, text }));
}

/** Nome de arquivo a partir do endereço. */
export function filenameFromUrl(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
    const clean = last.replace(/[^\p{L}\p{N}_.\- ]+/gu, "_").slice(0, 150);
    return /\.pdf$/i.test(clean) ? clean : `${clean || "documento"}.pdf`;
  } catch {
    return "documento.pdf";
  }
}

/**
 * Hosts locais liberados para os testes automatizados. Só vale com NODE_ENV=test:
 * em produção a lista é sempre vazia.
 */
export function testHostsFromEnv(): string[] {
  if (process.env.NODE_ENV !== "test") return [];
  return (process.env.SAFE_FETCH_TEST_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean);
}

export function maxDownloadBytes(): number {
  return Number(process.env.MAX_UPLOAD_MB ?? 100) * 1024 * 1024;
}
