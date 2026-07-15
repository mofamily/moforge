/**
 * 功能回归：P1-5 语义搜索（真实调用编译后的 AgentService.semanticSearchMessages）
 *
 * 直接 new 编译后的 AgentService，注入假 sessionManager + 假 embeddingProvider，绕过 sqlite，
 * 仅 mock 存储与向量化，验证「有 embedding 余弦排序」与「无 embedding 降级关键词」两条路径。
 *
 * 运行：node sim-verify/P1-5-semantic-search/semantic-search.cjs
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
  const { AgentService } = mod;

  console.log("\n=== P1-5 语义搜索：排序 + 降级（真实方法） ===");
  const VOCAB = ["登录", "jwt", "重构", "工具", "模块"];
  const fakeEmbed = (texts) =>
    texts.map((t) => {
      const s = (t || "").toLowerCase();
      return VOCAB.map((w) => (s.includes(w) ? 1 : 0));
    });

  const fakeRaw = [
    { id: "m1", role: "user", content: "帮我实现登录功能并接入 JWT" },
    { id: "m2", role: "user", content: "重构了工具调用流程" },
    { id: "m3", role: "assistant", content: "好的，我来创建登录入口" },
  ];

  const svc = new AgentService();
  svc.sessionManager = { loadSession: () => fakeRaw }; // 注入假存储，绕过 sqlite
  svc.initialized_ = true;                              // 跳过 initialize 的 loadCore

  // 场景1：有 embedding —— 真实走余弦排序
  svc.embeddingProvider = { embed: async (texts) => fakeEmbed(texts) };
  const r1 = await svc.semanticSearchMessages("sess", "登录", 10);
  check("有 embedding 时 degraded=false", r1.degraded === false, r1.degraded);
  check("排序为 m3 > m1 > m2（语义最相关排前）",
    JSON.stringify(r1.results.map((r) => r.id)) === JSON.stringify(["m3", "m1", "m2"]),
    r1.results.map((r) => ({ id: r.id, score: Number(r.score.toFixed(3)) })));
  check("m3 相似度最高(≈1)", r1.results[0].id === "m3" && Math.abs(r1.results[0].score - 1) < 1e-6, r1.results[0]);
  check("每条命中含 preview(前40字)与 role",
    r1.results.every((r) => typeof r.preview === "string" && r.preview.length <= 40 && typeof r.role === "string"));

  // 场景2：无 embedding —— 降级为关键词匹配，显式 degraded=true
  svc.embeddingProvider = null;
  const r2 = await svc.semanticSearchMessages("sess", "登录", 10);
  check("无 embedding 时 degraded=true（前端据此提示「语义检索未启用」）", r2.degraded === true, r2.degraded);
  check("关键词命中含 登录 的消息(m1,m3)，不含 m2",
    r2.results.length === 2 && r2.results.every((r) => ["m1", "m3"].includes(r.id)),
    r2.results.map((r) => r.id));
  check("降级结果 score 均为 0", r2.results.every((r) => r.score === 0), r2.results.map((r) => r.score));

  // 场景3：空历史会话
  svc.sessionManager = { loadSession: () => [] };
  svc.embeddingProvider = { embed: async (t) => fakeEmbed(t) };
  const r3 = await svc.semanticSearchMessages("sess", "任意", 10);
  check("空历史返回 results=[]", r3.results.length === 0, r3);

  console.log(`\n=== [P1-5] 结果：PASS ${pass} / FAIL ${fail} ===`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error("FAIL:", e && e.message); process.exit(2); });
