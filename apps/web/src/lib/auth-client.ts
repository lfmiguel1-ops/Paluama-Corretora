"use client";

import { createAuthClient } from "better-auth/react";

/** Cliente de autenticação usado pelas telas (login, troca e recuperação de senha). */
export const authClient = createAuthClient();
