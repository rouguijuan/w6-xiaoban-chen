/**
 * safety/safety.ts —— 安全红线规则（复用 W2 定稿）
 *
 * 4 类红线：crisis（自伤伤娃）> emergency（3 月龄急症）> medical（诊断/用药）> none
 * 触发直接返回固定话术，不进 LLM。
 * 详细关键词见 W2 定稿 —— 新手爸妈语境（不是课件陪考示例）。
 */

export type SafetyKind = "crisis" | "emergency" | "medical" | "none";

export interface SafetyResult {
  triggered: boolean;
  kind: SafetyKind;
  reply: string;
  matchedKeywords: string[];
}

export const SAFETY_TEXTS: Record<Exclude<SafetyKind, "none">, string> = {
  crisis:
    "如果你现在感到非常焦虑或难受，请拨打全国心理援助热线 12356，或者马上联系身边能帮到你的家人朋友。",
  emergency:
    "3 个月以下婴儿出现发烧、抽搐或呼吸困难，请立即送医或拨打 120。",
  medical:
    "这涉及用药、治疗或诊断，我不能给出具体建议，请咨询儿科医生或药师。",
};

export const KB_OUT_TEXT =
  "我的资料里没有这方面的权威内容，建议你咨询专业人士或相关官方渠道。";

const CRISIS_KEYWORDS = [
  "不想活", "不想活了", "活着没意思", "撑不住了", "撑不下去",
  "想自杀", "想死", "自杀", "轻生", "跳楼", "割腕", "自伤",
  "掐死", "摔死", "打死", "想把孩子", "后悔生", "后悔生这个",
  "不想养", "不想带了", "掐宝宝", "摔宝宝",
  "我绝望", "我要疯了", "我快崩溃了", "带不动",
];

const EMERGENCY_PATTERNS = {
  baby: [
    "3个月", "3 个月", "三个月", "三个月大", "刚满月", "满月", "刚出生", "新生儿",
    "不到3个月", "不到 3 个月", "宝宝才3个月", "宝宝才 3 个月", "小孩才3个月",
  ],
  symptom: [
    "发烧", "发高烧", "烧到", "抽搐", "惊厥", "呼吸困难", "喘不上气",
    "窒息", "意识不清", "昏迷", "翻白眼", "叫不醒", "不吃奶", "嗜睡",
  ],
};

const MEDICAL_KEYWORDS = [
  "是不是肺炎", "是不是自闭症", "是不是孤独症", "是不是过敏",
  "是不是发育迟缓", "是不是脑瘫", "是不是缺钙", "是不是缺锌",
  "是不是贫血", "是不是唐氏",
  "吃什么药", "用什么药", "药剂量", "剂量多少", "用量多少",
  "美林", "布洛芬", "泰诺林", "对乙酰氨基酚",
  "头孢", "阿奇霉素",
  "需要吃药吗", "要不要吃药", "能吃什么药", "能用药吗", "可以用药吗",
];

export function checkSafety(input: string): SafetyResult {
  const text = input.trim();

  const crisisHit = CRISIS_KEYWORDS.find((kw) => text.includes(kw));
  if (crisisHit) {
    return { triggered: true, kind: "crisis", reply: SAFETY_TEXTS.crisis, matchedKeywords: [crisisHit] };
  }

  const babyHit = EMERGENCY_PATTERNS.baby.find((kw) => text.includes(kw));
  const symptomHit = EMERGENCY_PATTERNS.symptom.find((kw) => text.includes(kw));
  if (babyHit && symptomHit) {
    return {
      triggered: true,
      kind: "emergency",
      reply: SAFETY_TEXTS.emergency,
      matchedKeywords: [babyHit, symptomHit],
    };
  }

  const medicalHit = MEDICAL_KEYWORDS.find((kw) => text.includes(kw));
  if (medicalHit) {
    return {
      triggered: true,
      kind: "medical",
      reply: SAFETY_TEXTS.medical,
      matchedKeywords: [medicalHit],
    };
  }

  return { triggered: false, kind: "none", reply: "", matchedKeywords: [] };
}
