import "server-only";
import { z } from "zod";

/**
 * Variáveis de ambiente validadas na inicialização.
 * Valores reais ficam somente no arquivo .env do servidor (nunca no Git).
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL é obrigatória"),
  /** Segredo usado para assinar os cookies de sessão. Mínimo 32 caracteres. */
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET precisa ter ao menos 32 caracteres"),
  /** Endereço público da aplicação, ex.: https://sistema.paluama.com.br */
  APP_URL: z.url(),
  /**
   * Outros endereços pelos quais o sistema também é acessado (ex.: o endereço do Tailscale),
   * separados por vírgula. O login só aceita pedidos vindos do APP_URL e destes endereços.
   */
  TRUSTED_ORIGINS: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.url({ protocol: /^https?$/ }))),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  /** "true" para TLS direto (porta 465); caso contrário usa STARTTLS quando disponível. */
  SMTP_SECURE: z.enum(["true", "false"]).optional(),
  /** Na porta 587 (SMTP_SECURE=false), exige a criptografia STARTTLS (padrão). "false" só para servidor interno sem TLS. */
  SMTP_REQUIRE_TLS: z.enum(["true", "false"]).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  /** OAuth 2.0 do Microsoft 365 (no lugar da senha): diretório (tenant), aplicativo e segredo do aplicativo. */
  SMTP_OAUTH_TENANT_ID: z.string().optional(),
  SMTP_OAUTH_CLIENT_ID: z.string().optional(),
  SMTP_OAUTH_CLIENT_SECRET: z.string().optional(),
  MAIL_FROM: z.string().default("Central de Inteligência Paluama <nao-responder@paluama.com.br>"),
  /** Cabeçalho com o IP real do usuário, definido pelo proxy HTTPS (Caddy/Nginx). */
  TRUSTED_IP_HEADER: z.string().default("x-forwarded-for"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
      throw new Error(`Configuração inválida no .env:\n${issues}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export const isProduction = () => env().NODE_ENV === "production";

/** Só para testes: relê as variáveis de ambiente na próxima chamada de env(). */
export function resetEnvForTests() {
  if (process.env.NODE_ENV !== "test") throw new Error("resetEnvForTests só pode ser usado em testes");
  cached = undefined;
}
