/**
 * store.ts —— 长期记忆存储模块（W5-01）
 *
 * 职责：
 *  1. 三类记忆 FACT / PREFERENCE / EVENT 的 JSON 文件持久化（data/memory.json）
 *  2. 去重：同 type + 同 content 只保留一条，重复写入只刷新 updatedAt
 *  3. 每类上限挤旧：FACT 20 条、PREFERENCE 10 条、EVENT 30 条，超限时挤掉最旧条目
 *
 * 存储按 updatedAt 倒序（最新在数组头部），挤旧时 pop 数组尾部即最旧条目。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type MemoryType = "FACT" | "PREFERENCE" | "EVENT";

export interface MemoryEntry {
  id: string;
  type: MemoryType;
  /** extract.ts 归一化后落盘的内容，例如「用户的名字是小陈」 */
  content: string;
  /** 记忆由哪个会话种入（跨会话评测中会话 A = seed-xiaochen） */
  sessionId: string;
  createdAt: string;
  updatedAt: string;
}

export type MemoryDB = Record<MemoryType, MemoryEntry[]>;

/** 每类记忆条数上限（课件约定值） */
export const TYPE_LIMIT: Record<MemoryType, number> = {
  FACT: 20,
  PREFERENCE: 10,
  EVENT: 30,
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = resolve(__dirname, "../../data/memory.json");

let seq = 0;

function emptyDB(): MemoryDB {
  return { FACT: [], PREFERENCE: [], EVENT: [] };
}

export function getDBPath(): string {
  return DATA_FILE;
}

export function loadDB(): MemoryDB {
  if (!existsSync(DATA_FILE)) {
    return emptyDB();
  }
  try {
    const raw = JSON.parse(readFileSync(DATA_FILE, "utf-8")) as Partial<MemoryDB>;
    return {
      FACT: raw.FACT ?? [],
      PREFERENCE: raw.PREFERENCE ?? [],
      EVENT: raw.EVENT ?? [],
    };
  } catch {
    // 文件损坏时按空库处理，避免整条聊天链路崩溃
    return emptyDB();
  }
}

export function saveDB(db: MemoryDB): void {
  mkdirSync(dirname(DATA_FILE), { recursive: true });
  writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), "utf-8");
}

/** 清空全部记忆（mem-eval.ts 每次开跑前调用，保证可重复执行） */
export function resetMemory(): MemoryDB {
  const db = emptyDB();
  saveDB(db);
  return db;
}

export interface AddResult {
  entry: MemoryEntry;
  /** true = 命中去重，只刷新了 updatedAt */
  deduped: boolean;
  /** 触发上限挤旧时，被挤掉的那条旧记忆 */
  evicted?: MemoryEntry;
}

export function addMemory(type: MemoryType, content: string, sessionId: string): AddResult {
  const db = loadDB();
  const now = new Date().toISOString();

  // —— 去重：同类型同 content 视为同一条记忆 ——
  const existing = db[type].find((e) => e.content === content);
  if (existing) {
    existing.updatedAt = now;
    saveDB(db);
    return { entry: existing, deduped: true };
  }

  seq += 1;
  const entry: MemoryEntry = {
    id: `${type.toLowerCase()}-${Date.now().toString(36)}-${seq}`,
    type,
    content,
    sessionId,
    createdAt: now,
    updatedAt: now,
  };

  // 新记忆插到队首（updatedAt 最新）
  db[type].unshift(entry);

  // —— 上限挤旧：超过该类上限时，队尾（最旧）条目出列 ——
  let evicted: MemoryEntry | undefined;
  const limit = TYPE_LIMIT[type];
  if (db[type].length > limit) {
    evicted = db[type].pop();
  }

  saveDB(db);
  return { entry, deduped: false, evicted };
}

export function countByType(type: MemoryType): number {
  return loadDB()[type].length;
}
