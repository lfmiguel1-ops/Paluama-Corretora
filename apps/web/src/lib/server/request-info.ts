import "server-only";
import { env } from "./env";

/**
 * IP do usuário. Em produção o Caddy/Nginx define o cabeçalho confiável
 * (TRUSTED_IP_HEADER); o primeiro valor da lista é o cliente original.
 */
export function clientIpFromHeaders(headers: Headers | undefined | null): string | null {
  if (!headers) return null;
  const raw = headers.get(env().TRUSTED_IP_HEADER);
  const ip = raw?.split(",")[0]?.trim();
  return ip ? ip.slice(0, 64) : null;
}

export function userAgentFromHeaders(headers: Headers | undefined | null): string | null {
  return headers?.get("user-agent")?.slice(0, 500) ?? null;
}
