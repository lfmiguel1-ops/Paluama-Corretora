import "server-only";
import { auditLogs, getDb } from "@paluama/db";

export type AuditAction =
  | "auth.login"
  | "auth.login_failed"
  | "auth.login_locked"
  | "auth.login_blocked_status"
  | "auth.logout"
  | "auth.password_reset_requested"
  | "auth.password_reset"
  | "auth.password_changed"
  | "auth.invitation_accepted"
  | "user.create"
  | "user.update"
  | "user.suspend"
  | "user.reactivate"
  | "user.deactivate"
  | "user.invitation_sent"
  | "user.import_csv"
  | "catalog.create"
  | "catalog.update"
  | "document.upload"
  | "document.version_upload"
  | "document.update"
  | "document.approve"
  | "document.reject"
  | "document.reprocess"
  | "document.validity"
  | "ai.consult"
  | "glossary.save"
  | "answer.share"
  | "answer.share_revoke"
  | "answer.email"
  | "document.source_check"
  | "document.page_create"
  | "document.page_update"
  | "document.page_rule"
  | "document.page_check"
  | "document.page_import"
  | "document.page_approve_list"
  | "document.auto_approve"
  | "document.submit"
  | "settings.update"
  | "settings.test_email";

export interface AuditEntry {
  action: AuditAction;
  actorUserId?: string | null;
  targetType?: string;
  targetId?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Nunca inclua senhas, tokens ou conteúdo de documentos. */
  details?: Record<string, unknown>;
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await getDb()
      .insert(auditLogs)
      .values({
        action: entry.action,
        actorUserId: entry.actorUserId ?? null,
        targetType: entry.targetType,
        targetId: entry.targetId,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent?.slice(0, 500) ?? null,
        details: entry.details,
      });
  } catch (error) {
    // A auditoria nunca deve derrubar a operação principal, mas a falha precisa aparecer no log.
    console.error("[auditoria] falha ao gravar registro", entry.action, error);
  }
}
