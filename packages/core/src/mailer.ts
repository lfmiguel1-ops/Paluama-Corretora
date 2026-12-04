/**
 * Envio de avisos por e-mail a partir do worker (o site tem o próprio módulo de e-mail).
 * Usa o mesmo SMTP do .env. Sem SMTP configurado, o aviso fica só na tela da Biblioteca.
 */
import nodemailer, { type Transporter } from "nodemailer";

export interface CoreMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

type Sink = (mail: CoreMail) => void | Promise<void>;
let testSink: Sink | undefined;
/** Só para testes: captura os e-mails em vez de enviar. */
export function setMailSinkForTests(sink: Sink | undefined) {
  testSink = sink;
}

let transporter: Transporter | undefined;

/** Envia e devolve false quando não há SMTP configurado (sem erro: o aviso continua na tela). */
export async function sendCoreMail(mail: CoreMail): Promise<boolean> {
  if (testSink) {
    await testSink(mail);
    return true;
  }
  const host = process.env.SMTP_HOST;
  if (!host) return false;
  transporter ??= nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    // Exige criptografia (STARTTLS) na porta 587; "false" só para servidor interno sem TLS.
    requireTLS: process.env.SMTP_SECURE !== "true" && process.env.SMTP_REQUIRE_TLS !== "false",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
  });
  await transporter.sendMail({ from: process.env.MAIL_FROM ?? "Central de Inteligência Paluama <nao-responder@paluama.com.br>", ...mail });
  return true;
}

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
