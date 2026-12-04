/**
 * 功能回归：后端映射（P2-7 context_usage / P1-4 context_hint / P1-5 余弦）—— 真实纯函数
 *
 * 直接 import 编译后的 server 模块，调用抽出的纯函数：
 *   - mapContextUsage(meta)  -> context_usage.usage
 *   - mapContextHint(meta)   -> context_hint.hint
 *   - cosineSimilarity(a,b)  -> 语义搜索排序
 * 验证「core 产出的 metadata」能被正确翻译成「前端用量面板/提示」且数值不丢。
 *
 * 运行：node sim-verify/server-mapping/server-mapping.cjs
 */
const path = require("path");
const { pathToFileURL } = require("url");

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ PASS:", name); }
  else { fail++; console.log("  ❌ FAIL:", name, extra !== undefined ? "=> " + JSON.stringify(extra) : ""); }
}

(async () => {
  const srvDir = path.resolve(__dirname, "..", "..", "packages/web/server/dist/services/agent-service.js");
  const mod = await import(pathToFileURL(srvDir).href);
  const { mapContextUsage, mapContextHint, cosineSimilarity } = mod;

  console.log("\n=== P2-7 / P1-4：context_info 元数据 -> 前端用量 & 提示（真实映射） ===");
  const meta = {
    tokenBreakdown: {
      systemPrompt: 120,
      topicSummaries: 80,
      memoryTurns: 210,
      recentMessages: 340,
      currentMessage: 30,
      total: 780,
    },
    turnsRetrieved: [7, 3, 12],
    topicsReferenced: ["thread-login"],
  };

  const usage = mapContextUsage(meta);
  check("historyTokens = recentMessages(340)", usage.historyTokens === 340, usage);
  check("retrievedTokens = memoryTurns(210)", usage.retrievedTokens === 210, usage);
  check("contextTokens = systemPrompt+topicSummaries(200)", usage.contextTokens === 200, usage);
  check("totalTokens = total(780)", usage.totalTokens === 780, usage);
  check("retrievedTurns = 3（P1-4 不再恒 0）", usage.retrievedTurns === 3, usage);
  check("topics 透传 [thread-login]", JSON.stringify(usage.topics) === JSON.stringify(["thread-login"]), usage);

  const hint = mapContextHint(meta);
  check("hint.label = 已引用 3 轮历史", hint.label === "已引用 3 轮历史", hint);
  check("hint.turnCount = 3", hint.turnCount === 3, hint);
  check("hint.topics 透传", JSON.stringify(hint.topics) === JSON.stringify(["thread-login"]), hint);

  console.log("\n=== 边界：空元数据（无记忆召回的新会话） ===");
  const emptyUsage = mapContextUsage({});
  check("空元数据 historyTokens=0", emptyUsage.historyTokens === 0, emptyUsage);
  check("空元数据 retrievedTurns=0", emptyUsage.retrievedTurns === 0, emptyUsage);
  check("空元数据 totalTokens=0", emptyUsage.totalTokens === 0, emptyUsage);
  const emptyHint = mapContextHint({});
  check("空元数据 label=已引用 0 轮历史", emptyHint.label === "已引用 0 轮历史", emptyHint);

  console.log("\n=== P1-5：余弦相似度（真实函数） ===");
  check("相同向量 => 1", Math.abs(cosineSimilarity([1, 2, 3], [1, 2, 3]) - 1) < 1e-9, cosineSimilarity([1, 2, 3], [1, 2, 3]));
  check("正交向量 => 0", Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-9, cosineSimilarity([1, 0], [0, 1]));
  check("长度不一致 => 0", cosineSimilarity([1, 2], [1, 2, 3]) === 0);
  check("含零向量 => 0", cosineSimilarity([0, 0], [1, 1]) === 0);
  const query = [1, 1];
  const v1 = [1, 0], v2 = [1, 0.9];
  check("query 更接近 v2（0.99 > 0.74）", cosineSimilarity(query, v2) > cosineSimilarity(query, v1),
    { v1: cosineSimilarity(query, v1), v2: cosineSimilarity(query, v2) });

  console.log(`\n=== [后端映射] 结果：PASS ${pass} / FAIL ${fail} ===`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error("IMPORT_FAIL:", e.message); process.exit(2); });
