/**
 * Baixa o modelo gratuito de busca por significado para MODEL_CACHE_DIR (uma única vez).
 * Usado na montagem das imagens Docker e no desenvolvimento local: npm run model:download
 */
import { embedQuery, EMBEDDING_MODEL } from "../src/embeddings";

const started = Date.now();
const vector = await embedQuery("teste de carregamento do modelo");
console.log(`Modelo ${EMBEDDING_MODEL} pronto em ${process.env.MODEL_CACHE_DIR ?? ".cache-modelos"} (${vector.length} dimensões, ${Date.now() - started} ms).`);
