import { hash, verify } from "@node-rs/argon2";

/**
 * Hash de senhas com Argon2id (parâmetros recomendados pela OWASP:
 * 19 MiB de memória, 2 iterações, paralelismo 1).
 * `algorithm: 2` corresponde a Argon2id na biblioteca @node-rs/argon2.
 */
const ARGON2_OPTIONS = {
  algorithm: 2,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword({ hash: stored, password }: { hash: string; password: string }) {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/shared/password-policy";
