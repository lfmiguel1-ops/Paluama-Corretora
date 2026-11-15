/**
 * Tabelas de autenticação.
 *
 * Os nomes de campos seguem o formato exigido pela biblioteca Better Auth
 * (camelCase no código); no banco as colunas ficam em snake_case
 * (configuração `casing: "snake_case"` do Drizzle).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  bigint,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const USER_ROLES = ["administrador", "gestor_documental", "funcionario"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ["ativo", "suspenso", "inativo"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    /** Sempre armazenado em minúsculas. */
    email: text().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    department: text(),
    role: text().$type<UserRole>().notNull().default("funcionario"),
    status: text().$type<UserStatus>().notNull().default("ativo"),
    lastLoginAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check(
      "users_role_check",
      sql`${t.role} in ('administrador', 'gestor_documental', 'funcionario')`,
    ),
    check("users_status_check", sql`${t.status} in ('ativo', 'suspenso', 'inativo')`),
    check("users_email_lowercase_check", sql`${t.email} = lower(${t.email})`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Token opaco da sessão (o cookie leva este valor assinado). */
    token: text().notNull().unique(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    ...timestamps,
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

/** Credenciais. Para login por e-mail/senha, `password` guarda o hash Argon2id. */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    ...timestamps,
  },
  (t) => [index("accounts_user_id_idx").on(t.userId)],
);

/**
 * Tokens temporários (ex.: recuperação de senha). O identificador é
 * gravado como hash SHA-256 (opção `verification.storeIdentifier: "hashed"`).
 */
export const verifications = pgTable(
  "verifications",
  {
    id: uuid().primaryKey().defaultRandom(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/** Contadores do limitador de requisições por IP (persistidos para sobreviver a reinícios). */
export const rateLimits = pgTable("rate_limits", {
  id: uuid().primaryKey().defaultRandom(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});
