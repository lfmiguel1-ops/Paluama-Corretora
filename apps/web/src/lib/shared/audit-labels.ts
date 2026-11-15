/** Descrição em português de cada ação registrada na auditoria. */
export const AUDIT_LABELS: Record<string, string> = {
  "auth.login": "Entrou na plataforma",
  "auth.login_failed": "Tentativa de login com senha incorreta",
  "auth.login_locked": "Login bloqueado por excesso de tentativas",
  "auth.login_blocked_status": "Login recusado (usuário suspenso ou inativo)",
  "auth.logout": "Saiu da plataforma",
  "auth.password_reset_requested": "Pediu recuperação de senha",
  "auth.password_reset": "Redefiniu a senha",
  "auth.password_changed": "Trocou a senha",
  "auth.invitation_accepted": "Ativou o acesso (convite)",
  "user.create": "Cadastrou usuário",
  "user.update": "Alterou dados de usuário",
  "user.suspend": "Suspendeu usuário",
  "user.reactivate": "Reativou usuário",
  "user.deactivate": "Inativou usuário",
  "user.invitation_sent": "Reenviou convite",
  "user.import_csv": "Importou usuários por CSV",
};
