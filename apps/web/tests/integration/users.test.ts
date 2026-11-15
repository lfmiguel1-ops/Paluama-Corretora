import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, userInvitations, users } from "@paluama/db";
import {
  acceptInvitation,
  createUserWithInvitation,
  importUsersFromCsv,
  listUsers,
  resendInvitation,
  setUserStatus,
  updateUser,
  UserManagementError,
} from "@/lib/server/users";
import { createActiveUser, seedAdmin, signIn, STRONG_PASSWORD, tokenFromLastEmail } from "../helpers";
import { sentEmails } from "../setup";

describe("cadastro e convite", () => {
  it("cria o funcionário, envia convite e guarda só o hash do token", async () => {
    const admin = await seedAdmin();
    const result = await createUserWithInvitation(
      { name: "Maria Souza", email: "Maria.Souza@Paluama.com.br", department: "Comercial", role: "funcionario" },
      admin,
    );
    expect(result.emailSent).toBe(true);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe("maria.souza@paluama.com.br");
    expect(sentEmails[0].subject).toContain("Convite");

    const token = tokenFromLastEmail();
    const [invitation] = await getDb().select().from(userInvitations);
    expect(invitation.tokenHash).not.toBe(token);
    expect(invitation.tokenHash).toHaveLength(64);

    const list = await listUsers(admin);
    const maria = list.find((u) => u.email === "maria.souza@paluama.com.br");
    expect(maria?.pendingInvitation).toBe(true);
    expect(maria?.department).toBe("Comercial");
  });

  it("não deixa entrar antes de definir a senha", async () => {
    const admin = await seedAdmin();
    await createUserWithInvitation({ name: "Joao Lima", email: "joao@paluama.com.br", role: "funcionario" }, admin);
    expect((await signIn("joao@paluama.com.br", STRONG_PASSWORD)).status).toBe(401);
  });

  it("aceita o convite uma única vez", async () => {
    const admin = await seedAdmin();
    await createUserWithInvitation({ name: "Ana Reis", email: "ana@paluama.com.br", role: "funcionario" }, admin);
    const token = tokenFromLastEmail();
    await acceptInvitation(token, STRONG_PASSWORD);
    expect((await signIn("ana@paluama.com.br", STRONG_PASSWORD)).status).toBe(200);
    await expect(acceptInvitation(token, "outra senha valida 123")).rejects.toBeInstanceOf(UserManagementError);
  });

  it("recusa convite expirado", async () => {
    const admin = await seedAdmin();
    await createUserWithInvitation({ name: "Caio Melo", email: "caio@paluama.com.br", role: "funcionario" }, admin);
    await getDb().update(userInvitations).set({ expiresAt: new Date(Date.now() - 1000) });
    await expect(acceptInvitation(tokenFromLastEmail(), STRONG_PASSWORD)).rejects.toThrow(/expirado/);
  });

  it("recusa senha fraca no convite", async () => {
    const admin = await seedAdmin();
    await createUserWithInvitation({ name: "Bia Rosa", email: "bia@paluama.com.br", role: "funcionario" }, admin);
    await expect(acceptInvitation(tokenFromLastEmail(), "curta1")).rejects.toThrow(/12 caracteres/);
    await expect(acceptInvitation(tokenFromLastEmail(), "apenasletrasmuitolongas")).rejects.toThrow(/letras e números/);
  });

  it("reenviar convite invalida o link anterior", async () => {
    const admin = await seedAdmin();
    const { userId } = await createUserWithInvitation(
      { name: "Davi Alves", email: "davi@paluama.com.br", role: "funcionario" },
      admin,
    );
    const firstToken = tokenFromLastEmail();
    await resendInvitation(userId, admin);
    const secondToken = tokenFromLastEmail();
    await expect(acceptInvitation(firstToken, STRONG_PASSWORD)).rejects.toBeInstanceOf(UserManagementError);
    await acceptInvitation(secondToken, STRONG_PASSWORD);
  });

  it("recusa e-mail duplicado", async () => {
    const admin = await seedAdmin();
    await createUserWithInvitation({ name: "Eva Dias", email: "eva@paluama.com.br", role: "funcionario" }, admin);
    await expect(
      createUserWithInvitation({ name: "Eva Dias 2", email: "EVA@paluama.com.br", role: "funcionario" }, admin),
    ).rejects.toThrow(/Já existe/);
  });

  it("convite deixa de valer quando o usuário é suspenso", async () => {
    const admin = await seedAdmin();
    const { userId } = await createUserWithInvitation(
      { name: "Fabio Cruz", email: "fabio@paluama.com.br", role: "funcionario" },
      admin,
    );
    const token = tokenFromLastEmail();
    await setUserStatus(userId, "suspenso", admin);
    await expect(acceptInvitation(token, STRONG_PASSWORD)).rejects.toBeInstanceOf(UserManagementError);
  });
});

describe("permissões no servidor", () => {
  it("funcionário e gestor não podem gerenciar usuários", async () => {
    const admin = await seedAdmin();
    const employee = await createActiveUser(admin, { role: "funcionario" });
    const manager = await createActiveUser(admin, { role: "gestor_documental" });
    for (const actor of [employee, manager]) {
      const asActor = { id: actor.id, role: actor.role };
      await expect(
        createUserWithInvitation({ name: "Alguem Novo", email: "novo@paluama.com.br", role: "administrador" }, asActor),
      ).rejects.toThrow(/permissão/);
      await expect(listUsers(asActor)).rejects.toThrow(/permissão/);
      await expect(setUserStatus(admin.id, "suspenso", asActor)).rejects.toThrow(/permissão/);
    }
  });

  it("mantém sempre pelo menos um administrador ativo", async () => {
    const admin = await seedAdmin();
    await expect(updateUser(admin.id, { name: "Admin", role: "funcionario" }, admin)).rejects.toThrow(
      /pelo menos um administrador/,
    );
    const other = await createActiveUser(admin, { role: "administrador" });
    await expect(setUserStatus(admin.id, "suspenso", admin)).rejects.toThrow(/própria conta/);
    await setUserStatus(admin.id, "suspenso", { id: other.id, role: "administrador" });
    const updated = await getDb().query.users.findFirst({ where: eq(users.id, admin.id) });
    expect(updated?.status).toBe("suspenso");
  });

  it("alterar perfil é registrado", async () => {
    const admin = await seedAdmin();
    const user = await createActiveUser(admin);
    await updateUser(user.id, { name: user.name, department: "Sinistros", role: "gestor_documental" }, admin);
    const updated = await getDb().query.users.findFirst({ where: eq(users.id, user.id) });
    expect(updated?.role).toBe("gestor_documental");
    expect(updated?.department).toBe("Sinistros");
  });
});

describe("importação CSV", () => {
  it("importa linhas válidas e explica as inválidas", async () => {
    const admin = await seedAdmin();
    await createUserWithInvitation({ name: "Ja Existe", email: "existe@paluama.com.br", role: "funcionario" }, admin);
    sentEmails.length = 0;
    const csv = [
      "Nome;E-mail;Departamento;Perfil",
      "Carla Nunes;carla@paluama.com.br;Comercial;Funcionário",
      '"Silva, Pedro";pedro@paluama.com.br;Técnico;gestor documental',
      "Sem Email;;Comercial;funcionario",
      "Ja Existe;existe@paluama.com.br;;funcionario",
      "Perfil Errado;perfil@paluama.com.br;;chefe",
      "Carla Nunes;carla@paluama.com.br;Comercial;Funcionário",
    ].join("\r\n");
    const results = await importUsersFromCsv(csv, admin);
    expect(results.map((r) => r.status)).toEqual(["criado", "criado", "erro", "ignorado", "erro", "ignorado"]);
    expect(sentEmails).toHaveLength(2);
    const pedro = await getDb().query.users.findFirst({ where: eq(users.email, "pedro@paluama.com.br") });
    expect(pedro?.name).toBe("Silva, Pedro");
    expect(pedro?.role).toBe("gestor_documental");
  });

  it("exige as colunas nome e email", async () => {
    const admin = await seedAdmin();
    await expect(importUsersFromCsv("foo,bar\n1,2", admin)).rejects.toThrow(/nome/);
  });
});
