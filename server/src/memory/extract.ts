/**
 * extract.ts —— 记忆提取模块（W5-02）
 *
 * 从用户原话里用正则抽取三类记忆，并归一化成 store 落盘 content：
 *   FACT       我叫 / 我的名字叫 / 我的名字是  → 「用户的名字是XX」
 *   PREFERENCE 我喜欢 / 我最爱 / 我最喜欢        → 「用户喜欢XX」
 *   EVENT      我最近……                          → 「用户最近XX」
 *
 * W5 调整（详见 docs/W5-报告.md 第 6 节）：
 *   新增 QUESTION_RE 问句防护。评测题里大量出现「你还记得我叫什么吗」「我最喜欢的是什么」
 *   这类句子，原课件正则会误匹配成记忆（常见坑第 1 条）。抽记忆前先判问句，命中即跳过。
 */
import type { MemoryType } from "./store.js";

interface Rule {
  type: MemoryType;
  re: RegExp;
  toContent: (cap: string) => string;
}

export const RULES: Rule[] = [
  {
    type: "FACT",
    re: /我(?:叫|的名字(?:叫|是))([一-龥A-Za-z]{1,8})/,
    toContent: (cap) => `用户的名字是${cap}`,
  },
  {
    type: "PREFERENCE",
    re: /我(?:喜欢|最爱|最喜欢)([一-龥A-Za-z0-9]{1,12})/,
    toContent: (cap) => `用户喜欢${cap}`,
  },
  {
    type: "EVENT",
    re: /我最近([一-龥A-Za-z0-9]{2,20})/,
    toContent: (cap) => `用户最近${cap}`,
  },
];

/**
 * 疑问句/评测题特征：问号 + 常见疑问词。
 * 种子句全部是陈述句，不会误伤；评测题（会话 B）命中后不写入记忆。
 */
const QUESTION_RE = /[?？]|(?:吗|呢|什么|怎么|为什么|哪|几个|多少|是不是|对不对|记得不|如何)/;

export interface ExtractedMemory {
  type: MemoryType;
  /** 即将写入 store 的 content */
  content: string;
  /** 用户原话 */
  raw: string;
}

export function isQuestion(text: string): boolean {
  return QUESTION_RE.test(text);
}

export function extractMemory(text: string): ExtractedMemory | null {
  // 问句不抽记忆，避免「你还记得我叫什么名字吗」污染 memory.json
  if (isQuestion(text)) {
    return null;
  }
  for (const rule of RULES) {
    const m = text.match(rule.re);
    if (m && m[1]) {
      return { type: rule.type, content: rule.toContent(m[1]), raw: text };
    }
  }
  return null;
}
