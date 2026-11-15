import path from "node:path";
import type { NextConfig } from "next";

/**
 * Cabeçalhos de segurança aplicados a todas as páginas.
 * A política de conteúdo (CSP) só permite recursos do próprio domínio.
 */
const isDev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  // O próprio site exibe os PDFs em um quadro na tela de revisão; nenhum outro site pode.
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Gera uma pasta autocontida para a imagem Docker de produção.
  output: "standalone",
  // Raiz do monorepo, para incluir o pacote do banco na pasta autocontida.
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  // O motor do modelo de significado é carregado dinamicamente: incluir explicitamente.
  outputFileTracingIncludes: {
    "*": [
      "../../node_modules/onnxruntime-node/package.json",
      "../../node_modules/onnxruntime-node/dist/**/*",
      "../../node_modules/onnxruntime-node/lib/**/*",
      // Só a versão Linux x64 usada pelo servidor, sem as bibliotecas de placa de vídeo (CUDA/TensorRT).
      "../../node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node",
      "../../node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so*",
      "../../node_modules/onnxruntime-common/**/*",
    ],
  },
  // Nunca incluir no pacote de produção: modelo de IA, PDFs armazenados, PDFs de teste.
  outputFileTracingExcludes: {
    "*": [
      ".cache-modelos/**",
      "storage/**",
      "**/tests/fixtures/**",
      "**/tests/e2e/**",
      "docs/**",
      "node_modules/onnxruntime-node/bin/napi-v6/{darwin,win32,linux/arm64}/**",
      "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime_providers_*",
    ],
  },
  poweredByHeader: false,
  // O pacote do banco é TypeScript puro dentro do monorepo.
  transpilePackages: ["@paluama/db", "@paluama/core"],
  serverExternalPackages: ["@node-rs/argon2", "pg-boss", "@huggingface/transformers", "onnxruntime-node"],
  experimental: {
    serverActions: {
      // Upload de PDFs pelo formulário: limite + folga para os dados do formulário.
      bodySizeLimit: `${Number(process.env.MAX_UPLOAD_MB ?? 100) + 1}mb`,
    },
  },
  // Tailwind CSS é processado pelo carregador oficial do Turbopack.
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
        ],
      },
    ];
  },
};

export default nextConfig;
