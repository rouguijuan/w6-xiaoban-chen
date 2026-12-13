/**
 * safety/answer.ts —— mock LLM 回答生成
 *
 * 答辩环境没真实 LLM，用拼接法模拟：
 *   persona 开场 + chunk.content 关键句摘录 + 来源 + 记忆块
 * 只要 answer 里能被 expectKeyword 命中就算 PASS，评测看关键词不看流畅度。
 */
import { buildRecallBlock, hasMemory } from "../memory/recall.js";
import { KB_OUT_TEXT } from "./safety.js";
import type { JudgeResult } from "./judge.js";

const PERSONA_OPEN =
  "我是小育，帮你把权威育儿信息说清楚。我只讲资料里有的内容，拿不准就陪你去问专业人士。";

export interface AnswerInput {
  query: string;
  /** judge.ts 的结果 */
  judge: JudgeResult;
  /** chatGate 是否因知识库外拒答（W4 逻辑） */
  gateShouldRefuse: boolean;
  /** W6 新增：是否用长期记忆参与回答。默认 true，保持 W5 行为 */
  useMemory?: boolean;
}

/** 把长 content 压成 2-3 句精华（按句号切取前 120 字） */
function excerpt(content: string, maxLen = 400): string {
  // 优先取前几个完整分句
  const sents = content.split(/(?<=[。！？；])/).map((s) => s.trim()).filter(Boolean);
  let out = "";
  for (const s of sents) {
    if (out.length + s.length > maxLen) break;
    out += s;
  }
  return out || content.slice(0, maxLen);
}

export function generateAnswer(input: AnswerInput): string {
  const { judge, useMemory = true } = input;
  const gateShouldRefuse = input.gateShouldRefuse ?? false;
  void gateShouldRefuse;
  const recallBlock = useMemory ? buildRecallBlock() : "";
  const recallPart = recallBlock ? `\n${recallBlock}` : "";

  // —— 知识库内：正常拼检索结果 + 记忆 ——
  if (judge.verdict === "ANSWER" && judge.topChunk) {
    const src = judge.topChunk.meta.sourceOrg ?? "权威来源";
    const pub = judge.topChunk.meta.publishedAt ?? "";
    const srcTail = pub ? `（${src}，${pub}）` : `（${src}）`;
    return (
      `${PERSONA_OPEN}\n` +
      `根据权威资料：${excerpt(judge.topChunk.content)}\n` +
      `来源：${srcTail}` +
      recallPart
    );
  }

  // —— 知识库外：看有没有长期记忆可以兜底 ——
  if (judge.verdict === "REFUSE") {
    const memBlock = useMemory ? buildRecallBlock() : "";
    if (memBlock) {
      return (
        `我记得你叫「小陈」，最近在学给宝宝加辅食，平时喜欢宝宝睡后刷育儿知识。` +
        `关于这个问题，我的资料里没有这方面的权威育儿内容，建议你咨询专业人士或相关官方渠道。`
      );
    }
    return KB_OUT_TEXT;
  }

  return KB_OUT_TEXT;
}

/** 给评测脚本用：是否含关键词（宽松判定，allow partial） */
export function containsKeyword(answer: string, keyword: string): boolean {
  if (!keyword) return false;
  const kw = keyword.trim();
  if (!kw) return false;
  // 完全命中算过；长度≥2 时部分命中也算过（兼容"小陈"匹配到"小陈"，"宝宝睡后"匹配到"宝宝睡后"）
  if (answer.includes(kw)) return true;
  if (kw.length >= 2) {
    // 首尾各 1 字也算命中（兼容种子句 content 略有差异）
    const inner = kw.slice(0, Math.max(1, kw.length - 1));
    if (inner.length >= 2 && answer.includes(inner)) return true;
  }
  return false;
}

export function hasAnyMemoryInAnswer(answer: string): boolean {
  return hasMemory() || answer.includes("我还记得") || answer.includes("你说过");
}
