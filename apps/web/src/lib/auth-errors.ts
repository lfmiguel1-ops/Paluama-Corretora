/** Traduz os códigos de erro da autenticação para mensagens em português. */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "E-mail ou senha incorretos.",
  ACCOUNT_TEMPORARILY_LOCKED:
    'Muitas tentativas com senha incorreta. Aguarde alguns minutos ou use "Esqueci minha senha".',
  ACCOUNT_NOT_ACTIVE: "Acesso não autorizado. Procure o administrador da plataforma.",
  INVALID_TOKEN: "Link inválido ou expirado. Peça um novo.",
  INVALID_PASSWORD: "Senha incorreta.",
  WEAK_PASSWORD: "Senha fraca.",
  PASSWORD_TOO_SHORT: "Senha muito curta.",
  TOO_MANY_ATTEMPTS: "Muitas tentativas. Aguarde alguns minutos.",
};

export function authErrorMessage(error: { code?: string; message?: string; status?: number } | null | undefined) {
  if (!error) return "Não foi possível concluir. Tente novamente.";
  if (error.code === "WEAK_PASSWORD" && error.message) return error.message;
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
  if (error.status === 429) return "Muitas tentativas em pouco tempo. Aguarde um minuto e tente de novo.";
  if (error.status === 403) return "Ação não permitida.";
  return "Não foi possível concluir. Tente novamente.";
}
