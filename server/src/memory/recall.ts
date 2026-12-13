/**
 * recall.ts —— 记忆召回模块（W5-01）
 *
 * 长期记忆是「用户级」而非「会话级」：召回不看当前 sessionId，
 * 因此会话 A（seed-wang）种入的记忆，会话 B（test-cold）照样召回，
 * 这正是验收 4「换会话后仍能叫出名字并引用旧事」的实现基础。
 */
import { loadDB, type MemoryEntry, type MemoryType } from "./store.js";

const ALL_TYPES: MemoryType[] = ["FACT", "PREFERENCE", "EVENT"];

export function recallMemories(types?: MemoryType[]): MemoryEntry[] {
  const db = loadDB();
  const keys = types ?? ALL_TYPES;
  // store 中每类已按 updatedAt 倒序，flatMap 后 FACT → PREFERENCE → EVENT
  return keys.flatMap((t) => db[t]);
}

export function hasMemory(): boolean {
  return recallMemories().length > 0;
}

/**
 * 拼成注入 chat 三段 prompt 的记忆块。
 * 空库返回空串 —— chat.ts 据此判断「gate 拒答时是否有记忆可放行」。
 */
export function buildRecallBlock(): string {
  const all = recallMemories();
  if (all.length === 0) {
    return "";
  }
  return `【长期记忆】${all.map((e) => e.content).join("；")}。`;
}
