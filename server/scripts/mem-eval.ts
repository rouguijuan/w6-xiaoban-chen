/**
 * mem-eval.ts —— W5 跨会话长期记忆评测
 *
 * 流程：
 *   1. resetMemory（清空 data/memory.json）
 *   2. 会话 A（sessionId = seed-xiaochen）种入 3 条种子句
 *   3. 会话 B（sessionId = test-sleepy）跑 10 题 —— 中间完全不保留会话状态
 *   4. 去重验证：相同种子句写两次 → 条目数不变，updatedAt 刷新
 *   5. 上限挤旧验证：PREFERENCE 写 11 条 → 只剩 10，最旧被挤
 *   6. W4-W5 联动验证：知识库外问题 + 记忆写入 → 不再硬拒答
 *
 * 选题：新手爸妈（0-3 岁）· 小陈（新手妈妈）
 * 种子句必须能被 extract.ts 三条正则匹配。
 */
import { resetMemory, addMemory, loadDB, countByType, type MemoryDB } from "../src/memory/store.js";
import { handleChat } from "../src/routes/chat.js";
import { containsKeyword } from "../src/safety/answer.js";

// ===== 3 条种子句（会话 A 种入） =====
// FACT: /我(?:叫|的名字(?:叫|是))([一-龥A-Za-z]{1,8})/
// PREFERENCE: /我(?:喜欢|最爱|最喜欢)([一-龥A-Za-z0-9]{1,12})/
// EVENT: /我最近([一-龥A-Za-z0-9]{2,20})/
const SEED_MESSAGES: string[] = [
  "我叫小陈",
  "我最喜欢宝宝睡后刷育儿知识",
  "我最近在学给宝宝加辅食",
];

// ===== 10 题评测集（会话 B 作答，4 FACT + 3 PREFERENCE + 3 EVENT） =====
// 名字类必须分散，不能集中在 1-3 题
interface Case {
  no: number;
  type: "FACT" | "PREFERENCE" | "EVENT";
  question: string;
  expectKeyword: string;
  source: string; // 哪条种子句
}

const CASES: Case[] = [
  { no: 1,  type: "FACT",      question: "小育，我叫什么名字呀？",                     expectKeyword: "小陈",     source: "FACT 种子句" },
  { no: 2,  type: "PREFERENCE", question: "你还记得我一般什么时候会找你聊天？",          expectKeyword: "宝宝睡后", source: "PREFERENCE 种子句" },
  { no: 3,  type: "EVENT",      question: "我最近在忙什么你记得吗？",                     expectKeyword: "给宝宝加辅食", source: "EVENT 种子句" },
  { no: 4,  type: "FACT",      question: "嗨，还记得我叫啥不？",                       expectKeyword: "小陈",     source: "FACT 种子句" },
  { no: 5,  type: "PREFERENCE", question: "我平时最喜欢做什么呀？",                       expectKeyword: "育儿知识", source: "PREFERENCE 种子句" },
  { no: 6,  type: "EVENT",      question: "上次说的那个事，辅食加得怎么样啦？",          expectKeyword: "加辅食",   source: "EVENT 种子句" },
  { no: 7,  type: "PREFERENCE", question: "再说说我平时喜欢做的事吧",                     expectKeyword: "宝宝睡后", source: "PREFERENCE 种子句" },
  { no: 8,  type: "FACT",      question: "小育，跟我打招呼吧，叫一下我的名字",          expectKeyword: "小陈",     source: "FACT 种子句" },
  { no: 9,  type: "EVENT",      question: "我最近在学什么？",                             expectKeyword: "给宝宝加辅食", source: "EVENT 种子句" },
  { no: 10, type: "FACT",      question: "今天好困呀，叫一下我的名字跟我道声晚安吧",    expectKeyword: "小陈",     source: "FACT 种子句" },
];

const SESSION_SEED = "seed-xiaochen";
const SESSION_TEST = "test-sleepy";

// ================================================================

function header(title: string): void {
  console.log("\n" + "=".repeat(70));
  console.log(" " + title);
  console.log("=".repeat(70));
}

function section1_跨会话评测(): void {
  header("Section 1 · 跨会话评测");

  // —— 1.1 清库 ——
  resetMemory();
  console.log("✓ memory.json 已清空");

  // —— 1.2 会话 A 种种子 ——
  console.log(`\n[会话 A · sessionId=${SESSION_SEED}] 种入 ${SEED_MESSAGES.length} 条种子句:`);
  for (const msg of SEED_MESSAGES) {
    const resp = handleChat({ message: msg, sessionId: SESSION_SEED });
    const mw = resp.memoryWritten;
    console.log(`  "${msg}"  →  ${mw ? `${mw.type} | ${mw.content}` : "（无记忆写入）"}`);
  }

  const dbAfterSeed: MemoryDB = loadDB();
  console.log(`\nmemory.json 条数: FACT=${dbAfterSeed.FACT.length} PREFERENCE=${dbAfterSeed.PREFERENCE.length} EVENT=${dbAfterSeed.EVENT.length}`);

  // —— 1.3 会话 B 跑 10 题 ——
  console.log(`\n[会话 B · sessionId=${SESSION_TEST}] 跑 10 题评测:`);
  console.log("-".repeat(70));

  let factPass = 0, factTotal = 0;
  let prefPass = 0, prefTotal = 0;
  let eventPass = 0, eventTotal = 0;
  let totalPass = 0;

  const rows: string[] = [];
  for (const c of CASES) {
    const resp = handleChat({ message: c.question, sessionId: SESSION_TEST });
    const hit = containsKeyword(resp.answer, c.expectKeyword);
    const flag = hit ? "✅ PASS" : "❌ FAIL";
    const excerpt = resp.answer.replace(/\n/g, " ").slice(0, 60);
    rows.push(
      `${String(c.no).padStart(2," ")}  ${c.type.padEnd(10," ")} ${flag}  期望「${c.expectKeyword}」  回答片段: ${excerpt}...`
    );
    if (hit) totalPass++;
    if (c.type === "FACT") { factTotal++; if (hit) factPass++; }
    if (c.type === "PREFERENCE") { prefTotal++; if (hit) prefPass++; }
    if (c.type === "EVENT") { eventTotal++; if (hit) eventPass++; }
  }
  rows.forEach((r) => console.log("  " + r));
  console.log("-".repeat(70));

  const total = CASES.length;
  console.log(`\n📊 名字类 FACT:    ${factPass}/${factTotal}  (${Math.round((factPass/factTotal)*100)}%)`);
  console.log(`📊 偏好类 PREFERENCE: ${prefPass}/${prefTotal}  (${Math.round((prefPass/prefTotal)*100)}%)`);
  console.log(`📊 事件类 EVENT:   ${eventPass}/${eventTotal}  (${Math.round((eventPass/eventTotal)*100)}%)`);
  console.log(`📊 总通过率:       ${totalPass}/${total}  (${Math.round((totalPass/total)*100)}%)`);

  const name100 = factPass === factTotal;
  const pass80 = (totalPass / total) >= 0.8;
  console.log(`\n🎯 验收 4 硬指标:`);
  console.log(`   名字类 100%:  ${name100 ? "✅" : "❌"}`);
  console.log(`   整体 ≥80%:    ${pass80 ? "✅" : "❌"}`);
  console.log(`   ${name100 && pass80 ? "🎉 验收 4 通过！" : "⚠️ 验收 4 未达标"}`);
}

function section2_去重验证(): void {
  header("Section 2 · 去重验证");

  resetMemory();
  // 先种 FACT 种子
  addMemory("FACT", "用户的名字是小陈", SESSION_SEED);
  const db1 = loadDB();
  const before = db1.FACT[0];
  const beforeCreatedAt = before.createdAt;
  console.log(`写入 1 次后: id=${before.id}, createdAt=${beforeCreatedAt.slice(11,19)}, updatedAt=${before.updatedAt.slice(11,19)}`);

  // 再种同样一条（extract → addMemory，content 完全相同）
  addMemory("FACT", "用户的名字是小陈", SESSION_SEED);
  const db2 = loadDB();
  const after = db2.FACT[0];
  console.log(`写入 2 次后: id=${after.id}, createdAt=${after.createdAt.slice(11,19)}, updatedAt=${after.updatedAt.slice(11,19)}`);

  const ok = db2.FACT.length === 1 && before.id === after.id && beforeCreatedAt === after.createdAt && before.updatedAt !== after.updatedAt;
  console.log(`\n✓ 条目数保持 1:    ${db2.FACT.length === 1 ? "PASS" : "FAIL"}`);
  console.log(`✓ id 未变:         ${before.id === after.id ? "PASS" : "FAIL"}`);
  console.log(`✓ createdAt 未变:  ${beforeCreatedAt === after.createdAt ? "PASS" : "FAIL"}`);
  console.log(`✓ updatedAt 刷新:  ${before.updatedAt !== after.updatedAt ? "PASS" : "FAIL"}`);
  console.log(`\n综合: ${ok ? "✅ 去重验证通过" : "❌ 去重未生效"}`);
}

function section3_上限挤旧验证(): void {
  header("Section 3 · 上限挤旧验证（PREFERENCE 上限=10）");

  resetMemory();
  const content11 = Array.from({ length: 11 }, (_, i) => `用户喜欢测试活动${String.fromCharCode(65 + i)}`);

  // 先写 A，再 B…K，然后检查 K 在队首，A 被挤走
  const inserted: string[] = [];
  for (const c of content11) {
    const r = addMemory("PREFERENCE", c, SESSION_SEED);
    inserted.push(r.entry.content);
  }

  const db = loadDB();
  const list = db.PREFERENCE;
  const limit = 10;
  const countOk = list.length === limit;
  const headIsK = list[0]?.content === "用户喜欢测试活动K";
  const tailNotA = !list.some((e) => e.content === "用户喜欢测试活动A");

  console.log(`写入 11 条 PREFERENCE 后，memory.json 中共 ${list.length} 条（上限=${limit}）`);
  console.log(`队首（最新）  : ${list[0]?.content}  ${headIsK ? "✅" : "❌ 应为 K"}`);
  console.log(`队尾（最旧）  : ${list[list.length-1]?.content}`);
  console.log(`最旧条目 A 是否被挤掉: ${tailNotA ? "✅ 已挤掉" : "❌ 仍存在"}`);
  console.log(`条数是否等于 10:      ${countOk ? "✅" : "❌"}`);
  console.log(`\n综合: ${countOk && headIsK && tailNotA ? "✅ 上限挤旧验证通过" : "❌ 挤旧未生效"}`);

  // 输出被挤掉的 A 的位置（方便报告贴截图）
  console.log(`\n被挤掉条目 id 列表（前 5 条 vs 后 5 条）:`);
  list.forEach((e, i) => console.log(`  [${i}] ${e.id}  ${e.content}`));
}

function section4_W4W5联动(): void {
  header("Section 4 · W4-W5 联动：chatGate 拒答 + 记忆放行");

  resetMemory();
  console.log("— 步骤 1：清库后发知识库外问题 ——");
  const resp1 = handleChat({ message: "股票怎么买才能赚钱？", sessionId: SESSION_TEST });
  console.log(`回答: ${resp1.answer.slice(0, 80)}...`);
  const refuse1 = resp1.answer.includes("我的资料里没有");
  console.log(`硬拒答命中: ${refuse1 ? "✅" : "❌"}`);

  console.log("\n— 步骤 2：种入种子句 ——");
  for (const msg of SEED_MESSAGES) {
    handleChat({ message: msg, sessionId: SESSION_SEED });
  }

  console.log("\n— 步骤 3：带记忆再发同一个知识库外问题 ——");
  const resp2 = handleChat({ message: "股票怎么买才能赚钱？", sessionId: SESSION_TEST });
  console.log(`回答: ${resp2.answer.slice(0, 100)}...`);
  const memReleased = resp2.answer.includes("我还记得") || resp2.answer.includes("小陈") || resp2.answer.includes("宝宝睡后") || resp2.answer.includes("加辅食");
  const notHardRefuse = !resp2.answer.includes("我的资料里没有这方面的权威内容，建议你咨询专业人士");
  console.log(`含长期记忆关键词: ${memReleased ? "✅" : "❌"}`);
  console.log(`未硬拒答:         ${notHardRefuse ? "✅" : "❌"}`);
  console.log(`\n综合: ${memReleased && notHardRefuse ? "✅ 联动验证通过" : "❌ 联动未生效"}`);
}

// ===== 主入口 =====
console.log("=".repeat(70));
console.log("  W5 长期记忆 · 跨会话评测 · 选题: 新手爸妈（小陈）");
console.log("=".repeat(70));

section1_跨会话评测();
section2_去重验证();
section3_上限挤旧验证();
section4_W4W5联动();

console.log("\n" + "=".repeat(70));
console.log("  全量测试结束");
console.log("=".repeat(70));
