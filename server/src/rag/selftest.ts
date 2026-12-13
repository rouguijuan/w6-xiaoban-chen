// selftest.ts — 手写余弦数学自测，运行：npx tsx src/rag/selftest.ts
import { cosineSimilarity } from "./similarity.js";

const cases: { name: string; a: number[]; b: number[]; expect: number }[] = [
  { name: "相同向量", a: [1, 0, 0], b: [1, 0, 0], expect: 1 },
  { name: "正交向量", a: [1, 0, 0], b: [0, 1, 0], expect: 0 },
  { name: "反向向量", a: [1, 0, 0], b: [-1, 0, 0], expect: -1 },
];

let failed = 0;
for (const c of cases) {
  const got = Number(cosineSimilarity(c.a, c.b).toFixed(6));
  const ok = got === c.expect;
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"} | ${c.name} | a=[${c.a}] b=[${c.b}] | 预期=${c.expect} | 结果=${got}`,
  );
}
process.exit(failed === 0 ? 0 : 1);
