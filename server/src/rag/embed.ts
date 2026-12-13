/**
 * embed.ts — SiliconFlow BAAI/bge-m3 向量化
 *
 * - export embedBatch()：调 POST https://api.siliconflow.cn/v1/embeddings，每批 25 条
 * - CLI（npm run rag:embed）：读 data/corpus/chunks.json → 全量向量化 → 写 data/vectors.json
 *
 * 路径说明：本文件位于 apps/server/src/rag/，运行时 cwd 可能是 apps/server/，
 * 一律用 __dirname 反推工程根，绝不写相对 cwd 的 "data/"，避免找不到文件。
 */
import * as fs from "node:fs";
import * as path from "node:path";
// dotenv 可选：跑 CLI 时手动 import；日常 index.ts 不引它
// （没有 dotenv 也不会崩，CLI 会 fallback 到 process.env）
// @ts-expect-error —— dotenv 是可选依赖，没装时自动跳过
const dotenvPromise = import("dotenv").catch(() => null);
dotenvPromise.then((dotenv) => {
  if (dotenv?.default?.config) {
    dotenv.default.config({ path: path.resolve(__dirname, "../../.env") });
  }
});

export const EMBED_MODEL = "BAAI/bge-m3";
export const EMBED_DIM = 1024;
const BATCH_SIZE = 25;
const EMBED_API = "https://api.siliconflow.cn/v1/embeddings";

// src/rag → src → server → apps → 工程根
const PROJECT_ROOT = path.resolve(__dirname, "../../../..");
const CHUNKS_PATH = path.join(PROJECT_ROOT, "data", "corpus", "chunks.json");
const VECTORS_PATH = path.join(PROJECT_ROOT, "data", "vectors.json");

interface ChunkMeta {
  sourceOrg: string;
  sourceTitle: string;
  sourceUrl: string;
}

interface Chunk {
  chunkId: string;
  docId: string;
  domain: string;
  heading: string;
  content: string;
  meta: ChunkMeta;
}

interface ChunkFile {
  summary: Record<string, number>;
  chunks: Chunk[];
}

export interface VectorRecord {
  chunkId: string;
  embedding: number[];
}

interface VectorFile {
  model: string;
  dim: number;
  count: number;
  generatedAt: string;
  vectors: VectorRecord[];
}

interface SiliconFlowEmbeddingResponse {
  data: { embedding: number[] }[];
  model: string;
}

/** 批量向量化：一次请求最多 25 条文本，返回与入参同序的向量数组 */
export async function embedBatch(texts: string[]): Promise<number[][]> {
  const apiKey = process.env.SILICONFLOW_API_KEY;
  if (!apiKey || apiKey === "sk-你的key") {
    throw new Error("缺少 SILICONFLOW_API_KEY：请复制 .env.example 为 .env 并填入真实 key");
  }
  const resp = await fetch(EMBED_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts, encoding_format: "float" }),
  });
  if (!resp.ok) {
    throw new Error(`Embedding API 失败 HTTP ${resp.status}: ${await resp.text()}`);
  }
  const data = (await resp.json()) as SiliconFlowEmbeddingResponse;
  return data.data.map((d) => d.embedding);
}

/** CLI 主流程：全量 chunks 向量化并落盘 */
async function main(): Promise<void> {
  const chunkFile = JSON.parse(fs.readFileSync(CHUNKS_PATH, "utf-8")) as ChunkFile;
  const chunks = chunkFile.chunks;
  console.log(`读取 ${chunks.length} 个 chunk，模型 ${EMBED_MODEL}，每批 ${BATCH_SIZE} 条`);

  const records: VectorRecord[] = [];
  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    // 标题 + 正文一起向量化，标题提供强语义锚点
    const texts = batch.map((c) => `${c.heading}\n${c.content}`);
    const embeddings = await embedBatch(texts);
    batch.forEach((c, idx) => records.push({ chunkId: c.chunkId, embedding: embeddings[idx] }));
    console.log(`  已向量化 ${records.length}/${chunks.length}`);
  }

  const dim = records[0]?.embedding.length ?? 0;
  const out: VectorFile = {
    model: EMBED_MODEL,
    dim,
    count: records.length,
    generatedAt: new Date().toISOString(),
    vectors: records,
  };
  fs.writeFileSync(VECTORS_PATH, JSON.stringify(out, null, 2), "utf-8");
  console.log(`写入 ${VECTORS_PATH}`);
  console.log(`model=${EMBED_MODEL} dim=${dim} count=${records.length}`);
  if (dim !== EMBED_DIM) throw new Error(`维度异常：期望 ${EMBED_DIM}，实际 ${dim}`);
}

// CLI 守卫：仅在直接执行 tsx src/rag/embed.ts 时跑 main；被 index.ts import 时不触发，
// 避免服务启动即误触发全量向量化并覆盖 data/vectors.json
const isCli = process.argv[1] != null && path.resolve(process.argv[1]) === __filename;
if (isCli) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
