/**
 * server/src/index.ts —— W6 入口：Express 5 + SSE + 流式逐字 + 静态托管
 *
 * 完整链路（W3/W4/W5 全部沿用，不许砍功能）：
 *   ① safety.checkSafety  → crisis/emergency/medical 三层红线，直接返回固定话术
 *   ② extractMemory + addMemory → FACT/PREFERENCE/EVENT 三类记忆种入（去重+挤旧）
 *   ③ 检索：优先 W3 真实向量（bge-m3 余弦 MIN_SCORE=0.45），key 缺失时 fallback W5 2-gram Jaccard
 *   ④ generateAnswer → W5 mock LLM 拼接（persona + chunk 摘录 + 记忆块 + 来源）
 *   ⑤ 逐字 SSE 吐出 → meta + message(delta) 逐条 + done
 *
 * 路径：
 *   data/corpus/chunks.json —— W2 定稿的 50 chunks（d1-d5 新手爸妈育儿）
 *   data/vectors.json        —— W3 生成的 bge-m3 向量（dim=1024）
 *   deploy/ecosystem.config.cjs —— PM2 配置（cwd=./server）
 *   deploy/nginx.conf            —— 反代 + HTTPS + proxy_buffering off
 */
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkSafety, SAFETY_TEXTS } from "./safety/safety.js";
import { judge, type JudgeResult } from "./safety/judge.js";
import { generateAnswer } from "./safety/answer.js";
import { extractMemory } from "./memory/extract.js";
import {
  addMemory,
  loadDB,
  resetMemory,
  getDBPath,
  type MemoryDB,
} from "./memory/store.js";
import { loadKnowledge, type KnowledgeChunk } from "./rag/retrieve.js";

// ---------- 先算 __dirname（ESM 必须显式算）----------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

// ---------- 引入 W3 真实向量检索 ----------
// 如果 vectors.json 存在且模型匹配 bge-m3，用余弦检索；没有就走 W5 Jaccard
let VECTOR_FILE:
  | {
      model: string;
      dim: number;
      count: number;
      vectors: { chunkId: string; embedding: number[] }[];
    }
  | null = null;

function tryLoadVectors(): void {
  const candidates = [
    path.resolve(__dirname, "../../data/vectors.json"),
    path.resolve(__dirname, "../../../data/vectors.json"),
    path.resolve(process.cwd(), "../data/vectors.json"),
    path.resolve(process.cwd(), "data/vectors.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const raw = JSON.parse(fs.readFileSync(p, "utf-8"));
        if (raw.model === "BAAI/bge-m3" && Array.isArray(raw.vectors)) {
          VECTOR_FILE = raw;
          console.log(
            `[W3-vec] 加载成功：model=${raw.model} dim=${raw.dim} count=${raw.count} → 用余弦检索（MIN_SCORE=0.45）`,
          );
          return;
        }
      } catch {
        // 忽略，继续 fallback
      }
    }
  }
  console.log("[W3-vec] 无可用向量文件 → 走 W5 2-gram Jaccard 检索");
}

tryLoadVectors();

// ---------- 向量化（W3 SiliconFlow embedBatch，key 缺失时返回 null 让上层 fallback）----------
const SILICONFLOW_API_KEY = process.env.SILICONFLOW_API_KEY ?? "";
const EMBED_MODEL = process.env.EMBED_MODEL || "BAAI/bge-m3";
const MIN_SCORE = 0.45; // W3 实测标定：育儿问题 0.58-0.81，无关问题 0.33-0.43

async function embedSingle(text: string): Promise<number[] | null> {
  if (!SILICONFLOW_API_KEY) return null;
  try {
    const resp = await fetch("https://api.siliconflow.cn/v1/embeddings", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SILICONFLOW_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: EMBED_MODEL, input: [text], encoding_format: "float" }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { data: { embedding: number[] }[] };
    return data.data[0]?.embedding ?? null;
  } catch {
    return null;
  }
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// ---------- Express 入口 ----------
const app = express();

app.use(express.json({ limit: "1mb" }));
// W6 作业要求：静态托管项目根 web/
app.use(express.static(path.resolve(__dirname, "../../web")));

// ---------- SSE 工具 ----------
function send(res: express.Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function setupSSE(res: express.Response): void {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
}

// ---------- /api/chat/stream ----------
interface ChatStreamBody {
  query?: string;
  sessionId?: string;
  useMemory?: boolean;
}

app.post("/api/chat/stream", async (req, res) => {
  setupSSE(res);
  const body = (req.body ?? {}) as ChatStreamBody;
  const query = (body.query ?? "").trim();
  const sessionId = body.sessionId || "demo-user";
  const useMemory = body.useMemory !== false;

  try {
    if (!query) {
      send(res, "meta", { error: "empty query" });
      send(res, "done", {});
      res.end();
      return;
    }

    // —— ① 安全红线 ——
    const safety = checkSafety(query);
    if (safety.triggered) {
      send(res, "meta", {
        safety: true,
        safetyKind: safety.kind,
        safetyText: SAFETY_TEXTS[safety.kind as "crisis" | "emergency" | "medical"],
        matchedKeywords: safety.matchedKeywords,
        refused: false,
        sources: [],
      });
      for (const ch of safety.reply) {
        send(res, "message", { delta: ch });
        await new Promise((r) => setTimeout(r, 15));
      }
      send(res, "done", { safety: true, kind: safety.kind });
      res.end();
      return;
    }

    // —— ② 种入长期记忆 ——
    if (useMemory) {
      const extracted = extractMemory(query);
      if (extracted) {
        addMemory(extracted.type, extracted.content, sessionId);
      }
    }

    // —— ③ 检索：优先 W3 向量，fallback W5 Jaccard ——
    const sources: Array<{
      chunkId: string;
      heading: string;
      domain: string;
      score: number;
      sourceOrg?: string;
      sourceUrl?: string;
    }> = [];
    let verdict: "ANSWER" | "REFUSE" = "REFUSE";
    let topChunk: KnowledgeChunk | undefined;

    if (VECTOR_FILE) {
      // 走 W3 真实向量检索
      const queryVec = await embedSingle(query);
      if (queryVec && queryVec.length === VECTOR_FILE.dim) {
        const hits = VECTOR_FILE.vectors
          .map((v) => ({
            chunkId: v.chunkId,
            score: cosine(queryVec, v.embedding),
          }))
          .filter((s) => s.score >= MIN_SCORE)
          .sort((a, b) => b.score - a.score)
          .slice(0, 5);

        if (hits.length > 0) {
          verdict = "ANSWER";
          const KB = loadKnowledge();
          for (const h of hits) {
            const c = KB.find((x) => x.chunkId === h.chunkId);
            if (c) {
              sources.push({
                chunkId: c.chunkId,
                heading: c.heading,
                domain: c.domain,
                score: Number(h.score.toFixed(4)),
                sourceOrg: c.meta?.sourceOrg,
                sourceUrl: c.meta?.sourceUrl,
              });
            }
          }
          topChunk = sources[0]
            ? KB.find((c) => c.chunkId === sources[0].chunkId)
            : undefined;
        }
      }
      // key 缺失 / 向量维度不匹配 / 低于 MIN_SCORE → 继续走 W5 Jaccard
    }

    if (verdict === "REFUSE") {
      // fallback W5 2-gram Jaccard
      const j: JudgeResult = judge(query);
      if (j.topChunk) {
        topChunk = j.topChunk;
      }
      if (j.verdict === "ANSWER" && j.topChunk) {
        verdict = "ANSWER";
        sources.push({
          chunkId: j.topChunk.chunkId,
          heading: j.topChunk.heading,
          domain: j.topChunk.domain,
          score: Number(j.topScore.toFixed(4)),
          sourceOrg: j.topChunk.meta?.sourceOrg,
          sourceUrl: j.topChunk.meta?.sourceUrl,
        });
        if (j.secondChunk && j.secondScore > 0) {
          sources.push({
            chunkId: j.secondChunk.chunkId,
            heading: j.secondChunk.heading,
            domain: j.secondChunk.domain,
            score: Number(j.secondScore.toFixed(4)),
          });
        }
      }
    }

    // —— ④ SSE meta ——
    const memDB = useMemory ? loadDB() : null;
    const memoryList = memDB
      ? [...memDB.FACT, ...memDB.PREFERENCE, ...memDB.EVENT]
      : [];

    send(res, "meta", {
      safety: false,
      sources,
      memory: memoryList,
      refused: verdict === "REFUSE" && memoryList.length === 0,
      sessionId,
      retrieval: VECTOR_FILE ? (SILICONFLOW_API_KEY ? "vector" : "jaccard-fallback") : "jaccard",
    });

    // —— ⑤ generateAnswer ——
    const answer = generateAnswer({
      query,
      judge: {
        verdict,
        topScore: sources[0]?.score ?? 0,
        topChunk,
        secondScore: sources[1]?.score ?? 0,
        secondChunk: sources[1]
          ? loadKnowledge().find((c) => c.chunkId === sources[1].chunkId)
          : undefined,
        reason: verdict === "ANSWER" ? (VECTOR_FILE ? "vector/MIN_SCORE=0.45" : "jaccard") : "无可用 chunk",
      },
      gateShouldRefuse: verdict === "REFUSE" && memoryList.length === 0,
      useMemory,
    });

    // —— ⑥ 逐字流式吐出 ——
    for (const ch of answer) {
      send(res, "message", { delta: ch });
      await new Promise((r) => setTimeout(r, 12));
    }

    send(res, "done", {
      refused: verdict === "REFUSE" && memoryList.length === 0,
      verdict,
    });
    res.end();
  } catch (err) {
    send(res, "error", {
      message: err instanceof Error ? err.message : String(err),
    });
    res.end();
  }
});

// ---------- /api/memory/:sessionId ----------
app.get("/api/memory/:sessionId", (_req, res) => {
  try {
    const db = loadDB();
    const flat = [...db.FACT, ...db.PREFERENCE, ...db.EVENT];
    res.json({ dbPath: getDBPath(), db, entries: flat });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.delete("/api/memory/:sessionId", (_req, res) => {
  try {
    const db: MemoryDB = resetMemory();
    res.json({ ok: true, db });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ---------- .env 泄露拦截（一票否决点，nginx.conf 里也有 deny 双保险）----------
app.get(/^\/(\.env|server\/\.env)(.*)?$/, (_req, res) => {
  res.status(404).send("Not Found");
});

app.listen(PORT, () => {
  console.log(`[W6] 小育 server on http://localhost:${PORT}`);
});
