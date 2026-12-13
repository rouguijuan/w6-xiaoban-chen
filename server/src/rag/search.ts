// search.ts — 手写 Top-K 余弦检索（零第三方库）：打分 → 阈值过滤 → 降序 → 取前 k
import { cosineSimilarity } from "./similarity.js";

export interface VectorRecord { chunkId: string; embedding: number[] }
export interface ScoredChunk { chunkId: string; score: number }

export function topK(queryVec: number[], vectors: VectorRecord[], k = 5, minScore = 0.3): ScoredChunk[] {
  return vectors
    .map((v) => ({ chunkId: v.chunkId, score: cosineSimilarity(queryVec, v.embedding) }))
    .filter((s) => s.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
