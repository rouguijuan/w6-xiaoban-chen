/**
 * rag/retrieve.ts —— 本地知识库加载
 *
 * 优先读项目根 data/corpus/chunks.json（W6 作业要求目录结构），
 * 兜底读 server/data/chunks.json（W5 原来的位置）。
 * 不依赖外部 embedding，用 judge.ts 自己的 2-gram Jaccard 做检索判定。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface KnowledgeChunkMeta {
  sourceOrg: string;
  sourceTitle: string;
  sourceUrl: string;
  publishedAt: string;
  [key: string]: unknown;
}

export interface KnowledgeChunk {
  docId: string;
  domain: string;
  chunkIndex: number;
  chunkId: string;
  heading: string;
  content: string;
  charCount: number;
  meta: KnowledgeChunkMeta;
}

interface ChunksFile {
  summary?: { chunksTotal?: number; filesTotal?: number };
  chunks: KnowledgeChunk[];
}

const __dirname = dirname(fileURLToPath(import.meta.url));

/** 候选路径：优先项目根 data/corpus → 兜底 server/data */
function resolveChunksPath(): string {
  const candidates = [
    resolve(__dirname, "../../data/corpus/chunks.json"),
    resolve(__dirname, "../../../data/corpus/chunks.json"),
    resolve(__dirname, "../data/chunks.json"),
    resolve(__dirname, "../../server/data/chunks.json"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0];
}

const CHUNKS_PATH = resolveChunksPath();

let cache: KnowledgeChunk[] | null = null;

export function loadKnowledge(): KnowledgeChunk[] {
  if (cache) return cache;
  if (!existsSync(CHUNKS_PATH)) {
    return [];
  }
  try {
    const raw = JSON.parse(readFileSync(CHUNKS_PATH, "utf-8")) as ChunksFile;
    cache = raw.chunks ?? [];
  } catch {
    cache = [];
  }
  return cache;
}

export function getDomainList(): string[] {
  const kb = loadKnowledge();
  const set = new Set(kb.map((c) => c.domain));
  return [...set].sort();
}

export function _invalidateCache(): void {
  cache = null;
}
