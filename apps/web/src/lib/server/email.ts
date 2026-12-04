import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";

/**
 * Envio de e-mails pelo SMTP corporativo configurado no .env.
 * Em desenvolvimento, o Mailpit (docker compose de desenvolvimento) captura as mensagens
 * em http://localhost:8025 sem enviá-las de verdade.
 */
let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  if (!transporter) {
    const e = env();
    if (!e.SMTP_HOST) {
      throw new Error("SMTP não configurado (SMTP_HOST ausente). Veja o .env.example.");
    }
    transporter = nodemailer.createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT ?? 587,
      secure: e.SMTP_SECURE === "true",
      // Sem isso, se o servidor de e-mail não oferecer criptografia, a senha e os links iriam abertos.
      requireTLS: e.SMTP_SECURE !== "true" && e.SMTP_REQUIRE_TLS !== "false",
      auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : undefined,
    });
  }
  return transporter;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Permite que os testes automatizados capturem e-mails sem SMTP. */
type Sink = (mail: OutgoingEmail) => void | Promise<void>;
let testSink: Sink | undefined;
export function setEmailSinkForTests(sink: Sink | undefined) {
  testSink = sink;
}

export async function sendEmail(mail: OutgoingEmail): Promise<void> {
  if (testSink) {
    await testSink(mail);
    return;
  }
  await getTransporter().sendMail({ from: env().MAIL_FROM, ...mail });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function layout(title: string, paragraphs: string[], action: { label: string; url: string }, footer: string) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`).join("");
  const logoUrl = `${env().APP_URL}/marca/logo-paluama.png`;
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1c1c">
<div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:8px;border-top:6px solid #e2001a;padding:32px">
<img src="${escapeHtml(logoUrl)}" width="180" alt="Paluama Corretora de Seguros" style="display:block;margin:0 0 8px;border:0">
<p style="margin:0 0 24px;font-size:12px;font-weight:bold;letter-spacing:0.5px;text-transform:uppercase;color:#141414">Central de Inteligência em Seguros</p>
<h1 style="margin:0 0 24px;font-size:22px;color:#141414">${escapeHtml(title)}</h1>
${body}
<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#e2001a;color:#ffffff;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">${escapeHtml(action.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#5c5c5c">Se o botão não funcionar, copie e cole este endereço no navegador:<br>${escapeHtml(action.url)}</p>
<p style="margin:24px 0 0;font-size:12px;color:#7a7a7a">${escapeHtml(footer)}</p>
</div></body></html>`;
  const text = `${title}\n\n${paragraphs.join("\n\n")}\n\n${action.label}: ${action.url}\n\n${footer}`;
  return { html, text };
}

export async function sendInvitationEmail(params: { to: string; name: string; url: string; expiresInHours: number }) {
  const { html, text } = layout(
    "Você foi convidado(a) para a Central de Inteligência",
    [
      `Olá, ${params.name}.`,
      "Um administrador da Paluama criou seu acesso à Central de Inteligência em Seguros. Para começar, defina sua senha pessoal no link abaixo.",
      `Este convite é pessoal e vale por ${params.expiresInHours} horas.`,
    ],
    { label: "Definir minha senha", url: params.url },
    "Se você não esperava este convite, ignore esta mensagem.",
  );
  await sendEmail({ to: params.to, subject: "Convite de acesso — Central de Inteligência Paluama", html, text });
}

export async function sendPasswordResetEmail(params: { to: string; name: string; url: string; expiresInMinutes: number }) {
  const { html, text } = layout(
    "Redefinição de senha",
    [
      `Olá, ${params.name}.`,
      "Recebemos um pedido para redefinir a sua senha na Central de Inteligência em Seguros.",
      `O link abaixo vale por ${params.expiresInMinutes} minutos e só pode ser usado uma vez.`,
    ],
    { label: "Redefinir senha", url: params.url },
    "Se não foi você quem pediu, ignore esta mensagem: sua senha atual continua valendo.",
  );
  await sendEmail({ to: params.to, subject: "Redefinição de senha — Central de Inteligência Paluama", html, text });
}
