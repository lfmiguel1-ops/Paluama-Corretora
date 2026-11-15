import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, eq, gt, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { accounts, getDb, sessions, userInvitations, users } from "@paluama/db";
import { parseCsv } from "@/lib/shared/csv";
import { can, isRole, ROLES, type Role, type Status } from "@/lib/shared/permissions";
import { writeAudit } from "./audit";
import { sendInvitationEmail } from "./email";
import { env } from "./env";
import { hashPassword } from "./password";
import { passwordSchema } from "@/lib/shared/password-policy";

/** Validade do convite de acesso. */
export const INVITATION_HOURS = 72;

/** Erro de regra de negócio, com mensagem pronta para mostrar ao usuário. */
export class UserManagementError extends Error {}

/** Quem está executando a ação (sempre obtido da sessão no servidor). */
export interface Actor {
  id: string;
  role: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

function assertCanManageUsers(actor: Actor) {
  if (!can(actor.role, "users.manage")) {
    throw new UserManagementError("Você não tem permissão para gerenciar usuários.");
  }
}

const roleSchema = z.enum(ROLES, { error: "Perfil inválido." });

export const userInputSchema = z.object({
  name: z.string().trim().min(3, "Informe o nome completo.").max(200, "Nome muito longo."),
  email: z
    .email("E-mail inválido.")
    .trim()
    .toLowerCase()
    .max(320, "E-mail muito longo."),
  department: z
    .string()
    .trim()
    .max(120, "Departamento muito longo.")
    .optional()
    .transform((v) => (v ? v : null)),
  role: roleSchema,
});
export type UserInput = z.input<typeof userInputSchema>;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Dados inválidos.";
}

/** Cria um novo convite (revogando os pendentes) e envia o e-mail. Retorna o link. */
async function issueInvitation(user: { id: string; name: string; email: string }, actor: Actor | null) {
  const db = getDb();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITATION_HOURS * 3_600_000);
  await db
    .update(userInvitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(userInvitations.userId, user.id),
        isNull(userInvitations.acceptedAt),
        isNull(userInvitations.revokedAt),
      ),
    );
  await db.insert(userInvitations).values({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: actor?.id ?? null,
  });
  const url = `${env().APP_URL}/convite?token=${encodeURIComponent(token)}`;
  return { url, expiresAt };
}

export interface CreateUserResult {
  userId: string;
  invitationUrl: string;
  emailSent: boolean;
  emailError?: string;
}

async function sendInvitationSafely(user: { name: string; email: string }, url: string) {
  try {
    await sendInvitationEmail({ to: user.email, name: user.name, url, expiresInHours: INVITATION_HOURS });
    return { emailSent: true as const };
  } catch (error) {
    console.error("[convite] falha no envio do e-mail", error);
    return { emailSent: false as const, emailError: "Não foi possível enviar o e-mail do convite." };
  }
}

/** Cadastra um funcionário e envia o convite para ele definir a senha. */
export async function createUserWithInvitation(input: UserInput, actor: Actor): Promise<CreateUserResult> {
  assertCanManageUsers(actor);
  const parsed = userInputSchema.safeParse(input);
  if (!parsed.success) throw new UserManagementError(firstIssue(parsed.error));
  const data = parsed.data;

  const db = getDb();
  const existing = await db.query.users.findFirst({ where: eq(users.email, data.email) });
  if (existing) throw new UserManagementError(`Já existe um usuário com o e-mail ${data.email}.`);

  const [created] = await db
    .insert(users)
    .values({ name: data.name, email: data.email, department: data.department, role: data.role, status: "ativo" })
    .returning({ id: users.id, name: users.name, email: users.email });

  const { url } = await issueInvitation(created, actor);
  const delivery = await sendInvitationSafely(created, url);
  await writeAudit({
    action: "user.create",
    actorUserId: actor.id,
    targetType: "user",
    targetId: created.id,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
    details: { email: data.email, role: data.role, emailSent: delivery.emailSent },
  });
  return { userId: created.id, invitationUrl: url, ...delivery };
}

/** Gera um novo convite para quem ainda não definiu senha (ou perdeu o prazo). */
export async function resendInvitation(userId: string, actor: Actor): Promise<CreateUserResult> {
  assertCanManageUsers(actor);
  const db = getDb();
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new UserManagementError("Usuário não encontrado.");
  if (user.status !== "ativo") throw new UserManagementError("Reative o usuário antes de reenviar o convite.");
  const { url } = await issueInvitation(user, actor);
  const delivery = await sendInvitationSafely(user, url);
  await writeAudit({
    action: "user.invitation_sent",
    actorUserId: actor.id,
    targetType: "user",
    targetId: user.id,
    ipAddress: actor.ipAddress,
    details: { emailSent: delivery.emailSent },
  });
  return { userId: user.id, invitationUrl: url, ...delivery };
}

/** Situação de um convite, para a tela "Definir senha". */
export async function findValidInvitation(token: string) {
  if (!token || token.length > 200) return null;
  const db = getDb();
  const invitation = await db.query.userInvitations.findFirst({
    where: and(
      eq(userInvitations.tokenHash, hashToken(token)),
      isNull(userInvitations.acceptedAt),
      isNull(userInvitations.revokedAt),
      gt(userInvitations.expiresAt, new Date()),
    ),
  });
  if (!invitation) return null;
  const user = await db.query.users.findFirst({ where: eq(users.id, invitation.userId) });
  if (!user || user.status !== "ativo") return null;
  return { invitation, user };
}

/** O funcionário define a senha a partir do convite. */
export async function acceptInvitation(token: string, password: string, meta: { ipAddress?: string | null } = {}) {
  const parsedPassword = passwordSchema.safeParse(password);
  if (!parsedPassword.success) throw new UserManagementError(firstIssue(parsedPassword.error));

  const found = await findValidInvitation(token);
  if (!found) {
    throw new UserManagementError("Convite inválido ou expirado. Peça um novo convite ao administrador.");
  }
  const { invitation, user } = found;
  const passwordHash = await hashPassword(parsedPassword.data);

  await getDb().transaction(async (tx) => {
    // Marca o convite como usado primeiro; a condição impede uso duplo simultâneo.
    const marked = await tx
      .update(userInvitations)
      .set({ acceptedAt: new Date() })
      .where(and(eq(userInvitations.id, invitation.id), isNull(userInvitations.acceptedAt)))
      .returning({ id: userInvitations.id });
    if (marked.length === 0) throw new UserManagementError("Este convite já foi utilizado.");

    const credential = await tx.query.accounts.findFirst({
      where: and(eq(accounts.userId, user.id), eq(accounts.providerId, "credential")),
    });
    if (credential) {
      await tx.update(accounts).set({ password: passwordHash }).where(eq(accounts.id, credential.id));
    } else {
      await tx.insert(accounts).values({
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: passwordHash,
      });
    }
    await tx.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
    // Revoga outros convites pendentes e sessões antigas do mesmo usuário.
    await tx
      .update(userInvitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(userInvitations.userId, user.id),
          isNull(userInvitations.acceptedAt),
          isNull(userInvitations.revokedAt),
        ),
      );
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
  });

  await writeAudit({
    action: "auth.invitation_accepted",
    actorUserId: user.id,
    targetType: "user",
    targetId: user.id,
    ipAddress: meta.ipAddress,
  });
  return { email: user.email };
}

async function countActiveAdmins(excludingUserId?: string) {
  const conditions = [eq(users.role, "administrador"), eq(users.status, "ativo")];
  if (excludingUserId) conditions.push(ne(users.id, excludingUserId));
  const [row] = await getDb()
    .select({ value: count() })
    .from(users)
    .where(and(...conditions));
  return row?.value ?? 0;
}

const updateSchema = userInputSchema.omit({ email: true });

/** Altera nome, departamento e perfil. */
export async function updateUser(userId: string, input: Omit<UserInput, "email">, actor: Actor) {
  assertCanManageUsers(actor);
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) throw new UserManagementError(firstIssue(parsed.error));
  const db = getDb();
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new UserManagementError("Usuário não encontrado.");

  const losingAdmin = user.role === "administrador" && parsed.data.role !== "administrador";
  if (losingAdmin && user.status === "ativo" && (await countActiveAdmins(user.id)) === 0) {
    throw new UserManagementError("É preciso manter pelo menos um administrador ativo.");
  }
  await db
    .update(users)
    .set({ name: parsed.data.name, department: parsed.data.department, role: parsed.data.role })
    .where(eq(users.id, userId));
  await writeAudit({
    action: "user.update",
    actorUserId: actor.id,
    targetType: "user",
    targetId: userId,
    ipAddress: actor.ipAddress,
    details: {
      changes: {
        ...(user.name !== parsed.data.name ? { name: true } : {}),
        ...(user.department !== parsed.data.department ? { department: true } : {}),
        ...(user.role !== parsed.data.role ? { role: { from: user.role, to: parsed.data.role } } : {}),
      },
    },
  });
}

/**
 * Suspende, inativa ou reativa um usuário. Suspender ou inativar encerra
 * imediatamente todas as sessões abertas e cancela convites pendentes.
 */
export async function setUserStatus(userId: string, status: Status, actor: Actor) {
  assertCanManageUsers(actor);
  if (userId === actor.id && status !== "ativo") {
    throw new UserManagementError("Você não pode suspender ou inativar a sua própria conta.");
  }
  const db = getDb();
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new UserManagementError("Usuário não encontrado.");
  if (user.status === status) return;
  if (status !== "ativo" && user.role === "administrador" && (await countActiveAdmins(user.id)) === 0) {
    throw new UserManagementError("É preciso manter pelo menos um administrador ativo.");
  }

  await db.transaction(async (tx) => {
    await tx.update(users).set({ status }).where(eq(users.id, userId));
    if (status !== "ativo") {
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      await tx
        .update(userInvitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(userInvitations.userId, userId),
            isNull(userInvitations.acceptedAt),
            isNull(userInvitations.revokedAt),
          ),
        );
    }
  });

  const action = status === "ativo" ? "user.reactivate" : status === "suspenso" ? "user.suspend" : "user.deactivate";
  await writeAudit({
    action,
    actorUserId: actor.id,
    targetType: "user",
    targetId: userId,
    ipAddress: actor.ipAddress,
    details: { from: user.status, to: status },
  });
}

export interface UserListItem {
  id: string;
  name: string;
  email: string;
  department: string | null;
  role: Role;
  status: Status;
  createdAt: Date;
  lastLoginAt: Date | null;
  /** true quando o usuário ainda não definiu a senha. */
  pendingInvitation: boolean;
}

export async function listUsers(actor: Actor): Promise<UserListItem[]> {
  assertCanManageUsers(actor);
  const db = getDb();
  const rows = await db.query.users.findMany({ orderBy: [asc(users.name)] });
  const withPassword = new Set(
    (
      await db
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(eq(accounts.providerId, "credential"))
    ).map((r) => r.userId),
  );
  return rows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    department: u.department,
    role: isRole(u.role) ? u.role : "funcionario",
    status: u.status,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
    pendingInvitation: !withPassword.has(u.id),
  }));
}

export async function getUserForAdmin(userId: string, actor: Actor) {
  assertCanManageUsers(actor);
  return getDb().query.users.findFirst({ where: eq(users.id, userId) });
}

// ---------------------------------------------------------------------------
// Importação de CSV
// ---------------------------------------------------------------------------

export const CSV_MAX_ROWS = 500;

export interface CsvImportRow {
  line: number;
  email: string;
  status: "criado" | "ignorado" | "erro";
  message: string;
}

const HEADER_ALIASES: Record<string, "name" | "email" | "department" | "role"> = {
  nome: "name",
  "nome completo": "name",
  email: "email",
  "e-mail": "email",
  departamento: "department",
  unidade: "department",
  "departamento ou unidade": "department",
  perfil: "role",
};

const ROLE_ALIASES: Record<string, Role> = {
  administrador: "administrador",
  admin: "administrador",
  "gestor documental": "gestor_documental",
  gestor_documental: "gestor_documental",
  gestor: "gestor_documental",
  funcionario: "funcionario",
  funcionário: "funcionario",
};

function normalizeHeader(h: string) {
  return h.trim().toLowerCase();
}

/**
 * Importa funcionários de um CSV com as colunas: nome, email, departamento, perfil.
 * Linhas com erro não interrompem as demais; o resultado lista o que aconteceu em cada uma.
 */
export async function importUsersFromCsv(csvText: string, actor: Actor): Promise<CsvImportRow[]> {
  assertCanManageUsers(actor);
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw new UserManagementError("O arquivo não tem linhas de dados.");
  if (rows.length - 1 > CSV_MAX_ROWS) {
    throw new UserManagementError(`O arquivo tem mais de ${CSV_MAX_ROWS} linhas. Divida em partes menores.`);
  }

  const header = rows[0].map(normalizeHeader);
  const columns: Partial<Record<"name" | "email" | "department" | "role", number>> = {};
  header.forEach((h, i) => {
    const key = HEADER_ALIASES[h];
    if (key && columns[key] === undefined) columns[key] = i;
  });
  if (columns.name === undefined || columns.email === undefined) {
    throw new UserManagementError('O cabeçalho precisa ter as colunas "nome" e "email".');
  }

  const results: CsvImportRow[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const line = i + 1;
    const email = (row[columns.email] ?? "").trim().toLowerCase();
    const roleRaw = columns.role !== undefined ? (row[columns.role] ?? "").trim().toLowerCase() : "";
    const role = roleRaw ? ROLE_ALIASES[roleRaw] : "funcionario";
    if (!role) {
      results.push({ line, email, status: "erro", message: `Perfil desconhecido: "${row[columns.role!]}".` });
      continue;
    }
    if (seen.has(email)) {
      results.push({ line, email, status: "ignorado", message: "E-mail repetido no próprio arquivo." });
      continue;
    }
    seen.add(email);
    try {
      const created = await createUserWithInvitation(
        {
          name: row[columns.name] ?? "",
          email,
          department: columns.department !== undefined ? row[columns.department] : undefined,
          role,
        },
        actor,
      );
      results.push({
        line,
        email,
        status: "criado",
        message: created.emailSent ? "Convite enviado." : "Criado, mas o e-mail do convite falhou.",
      });
    } catch (error) {
      if (error instanceof UserManagementError) {
        const duplicate = error.message.startsWith("Já existe");
        results.push({ line, email, status: duplicate ? "ignorado" : "erro", message: error.message });
      } else {
        throw error;
      }
    }
  }

  await writeAudit({
    action: "user.import_csv",
    actorUserId: actor.id,
    ipAddress: actor.ipAddress,
    details: {
      total: results.length,
      created: results.filter((r) => r.status === "criado").length,
      errors: results.filter((r) => r.status === "erro").length,
    },
  });
  return results;
}

/**
 * Cria o primeiro administrador (usado pelo script de instalação).
 * Não exige um ator, por isso só é chamado pela linha de comando no servidor.
 */
export async function bootstrapAdmin(input: { name: string; email: string; department?: string }) {
  const parsed = userInputSchema.safeParse({ ...input, role: "administrador" });
  if (!parsed.success) throw new UserManagementError(firstIssue(parsed.error));
  const db = getDb();
  const existing = await db.query.users.findFirst({ where: eq(users.email, parsed.data.email) });
  if (existing) throw new UserManagementError(`Já existe um usuário com o e-mail ${parsed.data.email}.`);
  const [created] = await db
    .insert(users)
    .values({ ...parsed.data, status: "ativo" })
    .returning({ id: users.id, name: users.name, email: users.email });
  const { url, expiresAt } = await issueInvitation(created, null);
  await writeAudit({
    action: "user.create",
    targetType: "user",
    targetId: created.id,
    details: { email: created.email, role: "administrador", via: "linha de comando" },
  });
  return { userId: created.id, invitationUrl: url, expiresAt };
}
