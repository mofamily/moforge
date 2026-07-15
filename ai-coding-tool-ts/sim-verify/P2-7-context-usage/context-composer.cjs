/**
 * 功能回归：P2-7 上下文用量 + P1-4 召回轮次（真实 ContextComposer）
 *
 * 用真实的 core.ContextComposer / core.MemoryRetriever，仅 mock 底层 RAG、Thread、Provider，
 * 验证 compose() 返回的 metadata 在「有记忆召回 / 无记忆 / 超限额压缩 / 当前消息重复注入」场景下正确。
 *
 * 运行：node sim-verify/P2-7-context-usage/context-composer.cjs
 */
const assert = require("assert");
const path = require("path");
const core = require(path.resolve(__dirname, "..", "..", "packages/core/dist/index.js"));

const { ContextComposer, MemoryRetriever } = core;

function makeRagService(turns) {
  return {
    searchConversation: async (sessionId, query, n) => {
      return turns
        .map((t) => ({ turnId: t.turnId, summary: t.summary, score: t.score }))
        .sort((a, b) => b.score - a.score)
        .slice(0, n);
    },
  };
}

function makeThreadManager(hasThread) {
  const thread = hasThread
    ? { id: "thread-login", name: "登录功能", summary: "讨论登录模块的实现与鉴权", keyFacts: [] }
    : undefined;
  return {
    getThreadForTurn: () => thread,
    getActiveThreads: () => [],
    getKeyFactsForThread: () => [],
  };
}

function makeProvider() {
  return {
    countTokens: async (messages) => {
      const arr = Array.isArray(messages) ? messages : [messages];
      return arr.reduce((n, m) => n + Math.ceil(((m && m.content ? m.content.length : 0) || 0) / 4), 0);
    },
  };
}

function buildComposer(ragTurns, hasThread, config) {
  const rag = makeRagService(ragTurns);
  const memRet = new MemoryRetriever(rag);
  const tm = makeThreadManager(hasThread);
  const provider = makeProvider();
  return new ContextComposer(memRet, tm, provider, config);
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ PASS:", name); }
  else { fail++; console.log("  ❌ FAIL:", name, extra !== undefined ? "=> " + JSON.stringify(extra) : ""); }
}

(async () => {
  console.log("\n=== 场景 A：有历史记忆召回（多轮对话用户） ===");
  {
    const composer = buildComposer(
      [
        { turnId: 7, summary: "用户之前让我创建了登录模块并接入 JWT", score: 0.92 },
        { turnId: 3, summary: "重构了工具调用流程，抽离了 bash 工具", score: 0.71 },
        { turnId: 12, summary: "补充了单元测试", score: 0.55 },
      ],
      true
    );
    const recent = [
      { role: "user", content: "我们接着把登录的记住我功能加上" },
      { role: "assistant", content: "好的，我先看一下现有登录实现" },
    ];
    const out = await composer.compose("sess-1", "把记住我功能加上", recent, 13);

    check("P1-4 turnsRetrieved 非恒 [] 且含 3 轮", Array.isArray(out.metadata.turnsRetrieved) && out.metadata.turnsRetrieved.length === 3, out.metadata.turnsRetrieved);
    check("P1-4 重排顺序为 [7,3,12]", JSON.stringify(out.metadata.turnsRetrieved) === JSON.stringify([7, 3, 12]), out.metadata.turnsRetrieved);

    const tb = out.metadata.tokenBreakdown;
    check("P2-7 tokenBreakdown 含全部语义化 key",
      ["systemPrompt", "topicSummaries", "memoryTurns", "recentMessages", "currentMessage", "total"].every((k) => k in tb), tb);
    check("P2-7 memoryTurns > 0（历史参考被计入）", (tb.memoryTurns || 0) > 0, tb.memoryTurns);
    check("P2-7 topicSummaries > 0（话题摘要被计入）", (tb.topicSummaries || 0) > 0, tb.topicSummaries);
    check("P2-7 recentMessages > 0", (tb.recentMessages || 0) > 0, tb.recentMessages);
    check("P2-7 total > 0", (tb.total || 0) > 0, tb.total);

    check("组装含 3 条历史参考(user)", out.messages.filter((m) => (m.content || "").startsWith("[历史参考，轮次")).length === 3);
    check("组装末尾为当前用户消息", out.messages[out.messages.length - 1].content === "把记住我功能加上");
    check("有话题摘要段(topic)", out.messages.some((m) => (m.content || "").includes("[当前话题]")));
    check("topicsReferenced = [当前线程 id]", JSON.stringify(out.metadata.topicsReferenced) === JSON.stringify(["thread-login"]), out.metadata.topicsReferenced);
  }

  console.log("\n=== 场景 B：无任何历史记忆（新会话/首轮） ===");
  {
    const composer = buildComposer([], false);
    const recent = [{ role: "user", content: "你好，帮我写一个快排" }];
    const out = await composer.compose("sess-2", "帮我写一个快排", recent, 1);

    check("P1-4 无记忆时 turnsRetrieved = []（诚实而非假数据）", Array.isArray(out.metadata.turnsRetrieved) && out.metadata.turnsRetrieved.length === 0, out.metadata.turnsRetrieved);
    check("无记忆时 memoryTurns = 0", (out.metadata.tokenBreakdown.memoryTurns || 0) === 0, out.metadata.tokenBreakdown.memoryTurns);
    check("无话题时 topicSummaries = 0", (out.metadata.tokenBreakdown.topicSummaries || 0) === 0, out.metadata.tokenBreakdown.topicSummaries);
    check("无话题时组装不含 [当前话题] 段", !out.messages.some((m) => (m.content || "").includes("[当前话题]")));
    check("无记忆时组装不含 [历史参考] 段", !out.messages.some((m) => (m.content || "").includes("[历史参考，轮次")));
  }

  console.log("\n=== 场景 C：上下文超限触发压缩（回归之前 memorySection.length bug） ===");
  {
    const composer = buildComposer(
      [
        { turnId: 7, summary: "用户之前让我创建了登录模块并接入 JWT，包含 token 刷新逻辑", score: 0.92 },
        { turnId: 3, summary: "重构了工具调用流程，抽离了 bash 工具并加了超时保护", score: 0.71 },
      ],
      true,
      { maxContextTokens: 5 }
    );
    const recent = [
      { role: "user", content: "这是一段非常非常长的近期对话内容用来撑爆 token 预算触发压缩逻辑" },
      { role: "assistant", content: "我明白了，下面我们继续推进这个很长很长很长很长很长的方案讨论" },
    ];
    let threw = false;
    let out;
    try {
      out = await composer.compose("sess-3", "继续推进很长很长的方案", recent, 9);
    } catch (e) {
      threw = true;
      console.log("    压缩分支抛错:", e.message);
    }
    check("压缩分支不抛异常（memorySection.length 已修正为 memory.messages.length）", !threw);
    if (out) {
      check("压缩后 turnsRetrieved 仍为 [7,3]（P1-4 在压缩场景下依旧正确）", JSON.stringify(out.metadata.turnsRetrieved) === JSON.stringify([7, 3]), out.metadata.turnsRetrieved);
      check("压缩后历史参考被替换为单条摘要占位", out.messages.filter((m) => (m.content || "").startsWith("[历史参考，轮次")).length === 0 && out.messages.some((m) => (m.content || "").includes("因空间限制已摘要")), out.messages.map((m) => m.content));
      check("压缩后 total 被重新计数且 > 0", (out.metadata.tokenBreakdown.total || 0) > 0, out.metadata.tokenBreakdown.total);
    }
  }

  console.log(`\n=== 场景 D：回归——agent-loop 调用契约（当前消息不得重复注入） ===`);
  {
    const composer = buildComposer(
      [{ turnId: 7, summary: "之前讨论过登录模块", score: 0.9 }],
      true
    );
    const history = [
      { role: "user", content: "之前我们聊了登录模块" },
      { role: "assistant", content: "对，已经接入了 JWT" },
    ];
    const current = "现在给登录加上记住我";

    const oldWay = await composer.compose("sess-d", current, [...history, { role: "user", content: current }], 3);
    const oldCount = oldWay.messages.filter((m) => m.content === current).length;
    check("旧契约下当前消息被重复注入(=2，证明 bug 存在)", oldCount === 2, oldCount);

    const newWay = await composer.compose("sess-d", current, history, 3);
    const newCount = newWay.messages.filter((m) => m.content === current).length;
    check("修复后当前消息仅注入一次(=1)", newCount === 1, newCount);

    check("修复后 total token 不再重复计入当前消息",
      (newWay.metadata.tokenBreakdown.total || 0) < (oldWay.metadata.tokenBreakdown.total || 0),
      { old: oldWay.metadata.tokenBreakdown.total, new: newWay.metadata.tokenBreakdown.total });
  }

  console.log(`\n=== [P2-7 + P1-4] 结果：PASS ${pass} / FAIL ${fail} ===`);
  process.exit(fail === 0 ? 0 : 1);
})();
