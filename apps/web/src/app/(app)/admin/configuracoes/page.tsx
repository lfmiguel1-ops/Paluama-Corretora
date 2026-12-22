import type { Metadata } from "next";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { ANSWER_MODELS, AUX_MODELS, currentSettings } from "@/lib/server/admin-settings";
import { SESSION_HOURS, PASSWORD_RESET_MINUTES } from "@/lib/server/auth";
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS } from "@/lib/server/login-lockout";
import { requirePermission } from "@/lib/server/session";
import { AiForm, RetentionForm, TestEmailForm } from "./forms";
import { ConfigTabs } from "@/app/(app)/config-tabs";


export const metadata: Metadata = { title: "Configurações" };

export default async function SettingsPage() {
  await requirePermission("settings.manage");
  const { ai, retention, integrations: i } = await currentSettings();
  return (
    <>
      <ConfigTabs current="geral" />
      <PageHeader title="Configurações" description="Parâmetros da plataforma. Senhas e chaves nunca aparecem aqui: ficam só no arquivo .env do servidor." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Inteligência artificial" description="Modelos, profundidade e limites de uso e de custo.">
          {!i.aiConfigured ? <div className="mb-4"><Alert tone="warning">A chave da API (ANTHROPIC_API_KEY) não está configurada no servidor: as consultas mostram só os trechos encontrados.</Alert></div> : null}
          <AiForm ai={ai} answerModels={ANSWER_MODELS} auxModels={AUX_MODELS} />
        </Card>
        <Card title="Prazos de guarda (retenção)" description="Registros mais antigos que o prazo são apagados todo dia às 3h30. Documentos e PDFs nunca são apagados por esta rotina.">
          <RetentionForm retention={retention as unknown as Record<string, number>} />
        </Card>
        <Card title="E-mail (SMTP)" description="Usado nos convites, na recuperação de senha e no envio de respostas.">
          <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Situação</dt>
            <dd>{i.smtpConfigured ? <Badge color="green">Configurado</Badge> : <Badge color="amber">Não configurado</Badge>}</dd>
            <dt className="text-muted">Servidor</dt><dd>{i.smtpHost ? `${i.smtpHost}:${i.smtpPort ?? 587}` : "—"}</dd>
            <dt className="text-muted">Login</dt><dd>{i.smtpHost ? i.smtpAuth : "—"}</dd>
            <dt className="text-muted">Remetente</dt><dd className="break-all">{i.mailFrom}</dd>
          </dl>
          <p className="mb-3 text-xs text-muted">Para alterar, edite SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD e MAIL_FROM no .env do servidor e reinicie (ver DEPLOYMENT.md).</p>
          <TestEmailForm />
        </Card>
        <Card title="Segurança e envio de arquivos" description="Valores definidos no servidor (consulte o responsável técnico para alterar).">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Tamanho máximo de PDF</dt><dd>{i.maxUploadMb} MB (MAX_UPLOAD_MB)</dd>
            <dt className="text-muted">Máximo de páginas</dt><dd>{i.maxPdfPages} (MAX_PDF_PAGES)</dd>
            <dt className="text-muted">Duração da sessão</dt><dd>{SESSION_HOURS} horas sem uso</dd>
            <dt className="text-muted">Bloqueio de login</dt><dd>{MAX_FAILED_ATTEMPTS} senhas erradas → {LOCKOUT_MINUTES} min</dd>
            <dt className="text-muted">Tentativas por IP</dt><dd>{i.signinRateLimit} por minuto</dd>
            <dt className="text-muted">Link de nova senha</dt><dd>vale {PASSWORD_RESET_MINUTES} minutos</dd>
          </dl>
        </Card>
      </div>
    </>
  );
}
