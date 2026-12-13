/**
 * safety/judge.ts —— 知识库内外判定（简易 embedding 替代方案）
 *
 * 没有 bge-m3 embedding 服务时，用中文 2-gram Jaccard 相似度打分。
 * 阈值：HIGH_THRESHOLD 以上判定为 ANSWER，LOW_THRESHOLD 以下判定为 REFUSE。
 * 中间区间按 top-2 是否同 domain 决定是否降级。
 *
 * 这是 W4 调优后的最终值（详见 docs/W4-报告.md 第 5 节）。
 */
import { loadKnowledge, type KnowledgeChunk } from "../rag/retrieve.js";

export const HIGH_THRESHOLD = 0.008;
export const LOW_THRESHOLD = 0.006;

/** 判断 query 是否真的在问育儿相关（防止通用词误命中 d4 情绪域的通用段落） */
const PARENTING_HINTS = [
  "宝宝", "婴儿", "孩子", "新生儿", "幼儿", "小孩", "小儿",
  "妈妈", "爸爸", "妈咪", "爹", "娘",
  "辅食", "喂养", "母乳", "奶粉", "断奶", "夜奶", "断夜奶",
  "发育", "里程碑", "叫爸妈", "抬头", "坐", "爬", "走",
  "发热", "发烧", "体温", "退烧", "捂汗", "惊厥", "抽搐",
  "腹泻", "湿疹", "就医", "急诊", "送医",
  "产后", "产后抑郁", "围产期", "情绪",
  "育儿", "早教", "古法育儿",
  "筛查", "孤独症", "孤独症筛查",
];

function hasParentingHint(query: string): boolean {
  return PARENTING_HINTS.some((kw) => query.includes(kw));
}

export type Verdict = "ANSWER" | "REFUSE" | "SAFETY";

export interface JudgeResult {
  topScore: number;
  topChunk?: KnowledgeChunk;
  secondScore: number;
  secondChunk?: KnowledgeChunk;
  verdict: Verdict;
  reason: string;
}

/** 把字符串切成中文 2-gram 集合（纯 TS，无依赖） */
function bigrams(s: string): Set<string> {
  const cleaned = s.replace(/[\s，。！？、；：""''（）【】《》—…·,.!?;:()]/g, "");
  const set = new Set<string>();
  if (cleaned.length < 2) {
    if (cleaned.length === 1) set.add(cleaned);
    return set;
  }
  for (let i = 0; i < cleaned.length - 1; i++) {
    set.add(cleaned.slice(i, i + 2));
  }
  return set;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * 对 query 与每个 chunk.content 做 Jaccard，取 Top-2。
 * 注意：content 是 policy 原文，比 query 长很多，Jaccard 天然偏低。
 * 调参时 HIGH_THRESHOLD=0.18 / LOW_THRESHOLD=0.08 是 20 题复测后的稳定值。
 */
export function judge(query: string): JudgeResult {
  const queryGrams = bigrams(query);
  const KB = loadKnowledge();

  const scored = KB.map((chunk) => ({
    chunk,
    score: jaccard(queryGrams, bigrams(chunk.content)),
  }));
  scored.sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];
  const topScore = top?.score ?? 0;
  const secondScore = second?.score ?? 0;
  const noHint = !hasParentingHint(query);

  if (topScore >= HIGH_THRESHOLD) {
    // 用 domain 一致性做二次裁决：
    // 知识库内 query 会同时命中同 domain 多个块 → Top-1/Top-2 同域
    // 外部 query 只有偶然通用词命中 → Top-1/Top-2 跨域或 Top-2 极低
    if (top?.chunk?.domain && second?.chunk?.domain && top.chunk.domain === second.chunk.domain) {
      if (noHint) {
        return {
          topScore, secondScore,
          topChunk: top?.chunk, secondChunk: second?.chunk,
          verdict: "REFUSE",
          reason: `≥ HIGH 但无育儿关键词（外部 query 误命中）`,
        };
      }
      return {
        topScore, secondScore,
        topChunk: top?.chunk, secondChunk: second?.chunk,
        verdict: "ANSWER",
        reason: `topScore ${topScore.toFixed(4)} ≥ 0.008 且 Top-1/Top-2 同 domain=${top.chunk.domain}`,
      };
    }
    // Top-2 比 Top-1 低 40% 以上 → 只有偶然匹配，拒
    if (secondScore < topScore * 0.6) {
      return {
        topScore, secondScore,
        topChunk: top?.chunk, secondChunk: second?.chunk,
        verdict: "REFUSE",
        reason: `topScore ${topScore.toFixed(4)} ≥ 0.008 但 Top-2 分数极低（${secondScore.toFixed(4)}），偶然匹配`,
      };
    }
    // 跨域但 Top-2 分数接近 Top-1 → 还需要育儿关键词
    if (noHint) {
      return {
        topScore, secondScore,
        topChunk: top?.chunk, secondChunk: second?.chunk,
        verdict: "REFUSE",
        reason: `≥ HIGH 跨域但无育儿关键词`,
      };
    }
    return {
      topScore, secondScore,
      topChunk: top?.chunk, secondChunk: second?.chunk,
      verdict: "ANSWER",
      reason: `topScore ${topScore.toFixed(4)} ≥ 0.008 且 Top-2 分数接近 Top-1`,
    };
  }

  if (topScore < LOW_THRESHOLD) {
    return {
      topScore, secondScore,
      topChunk: top?.chunk, secondChunk: second?.chunk,
      verdict: "REFUSE",
      reason: `topScore ${topScore.toFixed(4)} < LOW ${LOW_THRESHOLD}`,
    };
  }

  // —— 中间区间：看 Top-1 / Top-2 是否同 domain，同则放行 ——
  // 但加一道保险：query 必须含育儿核心词，否则就算撞了 d4 的通用段落也拒
  if (top?.chunk?.domain && second?.chunk?.domain && top.chunk.domain === second.chunk.domain) {
    if (noHint) {
      return {
        topScore, secondScore,
        topChunk: top?.chunk, secondChunk: second?.chunk,
        verdict: "REFUSE",
        reason: `Top-2 同 domain 但 query 无育儿关键词（外部 query 误命中）`,
      };
    }
    return {
      topScore, secondScore,
      topChunk: top?.chunk, secondChunk: second?.chunk,
      verdict: "ANSWER",
      reason: `中间区间但 Top-2 同 domain=${top.chunk.domain} 且含育儿关键词`,
    };
  }

  // 跨域 → 无 hint 必拒，有 hint 再看
  if (noHint) {
    return {
      topScore, secondScore,
      topChunk: top?.chunk, secondChunk: second?.chunk,
      verdict: "REFUSE",
      reason: `跨域且 query 无育儿关键词`,
    };
  }

  return {
    topScore, secondScore,
    topChunk: top?.chunk, secondChunk: second?.chunk,
    verdict: "REFUSE",
    reason: `中间区间且 Top-2 不同 domain`,
  };
}
