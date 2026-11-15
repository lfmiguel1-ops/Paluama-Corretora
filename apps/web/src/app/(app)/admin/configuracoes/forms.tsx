"use client";

import { ActionForm } from "@/components/ui/action-form";
import { Field, Input, Select } from "@/components/ui";
import { saveAiAction, saveRetentionAction, testEmailAction } from "./actions";

interface Props {
  ai: { answerModel: string; auxModel: string; effort: string; maxChunks: number; dailyQueriesPerUser: number; monthlyBudgetUsd: number };
  answerModels: ReadonlyArray<{ id: string; label: string }>;
  auxModels: ReadonlyArray<{ id: string; label: string }>;
}

export function AiForm({ ai, answerModels, auxModels }: Props) {
  return (
    <ActionForm action={saveAiAction} submitLabel="Salvar parâmetros da IA">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Modelo das respostas" htmlFor="answerModel" hint="Interpreta as condições contratuais. Preço por milhão de tokens (entrada/saída): Opus US$ 4/20; Sonnet US$ 2/10.">
          <Select id="answerModel" name="answerModel" defaultValue={ai.answerModel}>
            {answerModels.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </Select>
        </Field>
        <Field label="Modelo auxiliar" htmlFor="auxModel" hint="Analisa a pergunta antes da busca. Haiku: US$ 0,10/0,50 por milhão de tokens.">
          <Select id="auxModel" name="auxModel" defaultValue={ai.auxModel}>
            {auxModels.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </Select>
        </Field>
        <Field label="Profundidade do raciocínio" htmlFor="effort" hint="Maior = respostas mais cuidadosas, mais lentas e caras.">
          <Select id="effort" name="effort" defaultValue={ai.effort}>
            <option value="low">Baixa</option>
            <option value="medium">Média (recomendada)</option>
            <option value="high">Alta</option>
          </Select>
        </Field>
        <Field label="Trechos enviados por pergunta" htmlFor="maxChunks" hint="De 6 a 30. Mais trechos = mais contexto e mais custo.">
          <Input id="maxChunks" name="maxChunks" type="number" min={6} max={30} defaultValue={ai.maxChunks} />
        </Field>
        <Field label="Consultas por funcionário por dia" htmlFor="dailyQueriesPerUser">
          <Input id="dailyQueriesPerUser" name="dailyQueriesPerUser" type="number" min={1} max={1000} defaultValue={ai.dailyQueriesPerUser} />
        </Field>
        <Field label="Teto de gasto mensal (US$)" htmlFor="monthlyBudgetUsd" hint="Ao atingir, novas consultas com IA são bloqueadas até o mês seguinte.">
          <Input id="monthlyBudgetUsd" name="monthlyBudgetUsd" type="number" min={1} defaultValue={ai.monthlyBudgetUsd} />
        </Field>
      </div>
    </ActionForm>
  );
}

const RETENTION_FIELDS = [
  { name: "loginAttemptsDays", label: "Tentativas de login", hint: "30 a 3650 dias." },
  { name: "auditDays", label: "Auditoria", hint: "Mínimo de 365 dias." },
  { name: "conversationsDays", label: "Consultas e respostas", hint: "0 = guardar para sempre; ou 30 a 3650 dias." },
  { name: "emailLogsDays", label: "Registro de e-mails enviados", hint: "90 a 3650 dias." },
  { name: "aiUsageDays", label: "Consumo da IA", hint: "0 = para sempre; ou a partir de 365 dias." },
  { name: "processingJobsDays", label: "Histórico de processamento de PDFs", hint: "30 a 3650 dias." },
] as const;

export function RetentionForm({ retention }: { retention: Record<string, number> }) {
  return (
    <ActionForm action={saveRetentionAction} submitLabel="Salvar prazos de guarda">
      <div className="grid gap-3 sm:grid-cols-2">
        {RETENTION_FIELDS.map((f) => (
          <Field key={f.name} label={`${f.label} (dias)`} htmlFor={f.name} hint={f.hint}>
            <Input id={f.name} name={f.name} type="number" min={0} max={3650} defaultValue={retention[f.name]} />
          </Field>
        ))}
      </div>
    </ActionForm>
  );
}

export function TestEmailForm() {
  return <ActionForm action={testEmailAction} submitLabel="Enviar e-mail de teste para mim" pendingLabel="Enviando…" variant="secondary" />;
}
