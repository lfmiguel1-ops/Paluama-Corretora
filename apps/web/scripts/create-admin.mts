/**
 * Cria o PRIMEIRO administrador da plataforma (uso único na instalação).
 *
 * Uso (no servidor):
 *   npm run admin:create -- --nome "Maria Souza" --email maria@paluama.com.br [--departamento TI]
 *
 * O script mostra o link do convite na tela. Abra-o para definir a senha.
 * Os demais usuários devem ser cadastrados pelo painel Administração > Usuários.
 */
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

// Em produção as variáveis vêm do ambiente do contêiner; localmente, do arquivo .env.
if (!process.env.DATABASE_URL) {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

const { values } = parseArgs({
  options: {
    nome: { type: "string" },
    email: { type: "string" },
    departamento: { type: "string" },
  },
});

if (!values.nome || !values.email) {
  console.error('Uso: npm run admin:create -- --nome "Nome Completo" --email pessoa@paluama.com.br');
  process.exit(1);
}

const { bootstrapAdmin, UserManagementError } = await import("../src/lib/server/users.ts");
const { getPool } = await import("@paluama/db");

try {
  const result = await bootstrapAdmin({ name: values.nome, email: values.email, department: values.departamento });
  console.log("\nAdministrador criado com sucesso.");
  console.log("Abra o link abaixo para definir a senha (válido até", result.expiresAt.toLocaleString("pt-BR"), "):\n");
  console.log(result.invitationUrl, "\n");
} catch (error) {
  if (error instanceof UserManagementError) {
    console.error("Não foi possível criar:", error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await getPool().end();
}
