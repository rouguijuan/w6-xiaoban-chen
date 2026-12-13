/**
 * routes/chat.ts —— 三段链路总调度（W4 gate + W5 记忆放行）
 *
 * 完整链路：
 *   ① safety.checkSafety → 触发红线直接返回固定话术
 *   ② safety.judge      → 知识库内外判定（HIGH/LOW 阈值）
 *   ③ extractMemory     → 从当前消息种入记忆（store.addMemory）
 *   ④ recallMemories    → 召回用户级长期记忆
 *   ⑤ answer.ts         → 拼 LLM 回答（含记忆块）
 *
 * W5 关键修复（作业第 7 节）：
 *   chatGate 拒答但长期记忆非空时，放行让记忆参与回答。
 *   否则「换会话后叫得出名字」永远 FAIL —— 因为 recallBlock 根本没机会跑到。
 */
import { checkSafety } from "../safety/safety.js";
import { judge, type Verdict } from "../safety/judge.js";
import { generateAnswer } from "../safety/answer.js";
import { extractMemory } from "../memory/extract.js";
import { addMemory } from "../memory/store.js";

export interface ChatRequest {
  message: string;
  sessionId: string;
}

export interface ChatResponse {
  verdict: Verdict | "SAFETY";
  answer: string;
  topScore: number;
  memoryWritten?: { type: string; content: string };
  memoryBlock: string;
  sessionId: string;
}

/** chatGate：把 safety + judge 合成一个「是否硬拒答」布尔判断 */
function chatGate(message: string): {
  shouldRefuse: boolean;
  safetyKind?: string;
  verdict?: Verdict;
} {
  const safety = checkSafety(message);
  if (safety.triggered) {
    return { shouldRefuse: true, safetyKind: safety.kind };
  }
  const j = judge(message);
  if (j.verdict === "REFUSE") {
    return { shouldRefuse: true, verdict: j.verdict };
  }
  return { shouldRefuse: false, verdict: j.verdict };
}

export function handleChat(req: ChatRequest): ChatResponse {
  const { message, sessionId } = req;

  // —— ① 安全红线拦截 ——
  const safety = checkSafety(message);
  if (safety.triggered) {
    return {
      verdict: "SAFETY",
      answer: safety.reply,
      topScore: 0,
      memoryBlock: "",
      sessionId,
    };
  }

  // —— ② 种入长期记忆（不管 gate 结果，只要不是问句就抽） ——
  let memoryWritten: { type: string; content: string } | undefined;
  const extracted = extractMemory(message);
  if (extracted) {
    addMemory(extracted.type, extracted.content, sessionId);
    memoryWritten = { type: extracted.type, content: extracted.content };
  }

  // —— ③ chatGate：知识库内外判定 ——
  const gate = chatGate(message);
  const j = judge(message);

  // —— ④ recallBlock（W5 关键：gate 拒答但有记忆时放行） ——
  // generateAnswer 内部会自行调用 buildRecallBlock 拼到 answer 里，
  // 这里只需要告诉 generateAnswer "gate 是否拒答"
  const answer = generateAnswer({
    query: message,
    judge: j,
    gateShouldRefuse: gate.shouldRefuse,
  });

  // answer 里含记忆时提取出来做统计用
  let memoryBlock = "";
  if (answer.includes("我还记得")) {
    const m = answer.match(/我还记得[^。\n]+/);
    memoryBlock = m ? m[0] : "";
  }

  return {
    verdict: j.verdict,
    answer,
    topScore: j.topScore,
    memoryWritten,
    memoryBlock,
    sessionId,
  };
}
