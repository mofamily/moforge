/**
 * #186 轮末总结事实清单测试。
 *
 * 创建于 2026-10-30 15:38。
 *
 * 目标：证明总结输入不再按「对话条数」丢事实 —— 30 次工具调用每一条都进清单；
 * 超长输出只做首尾压缩并显式标注，不会整条消失。
 */
import { describe, expect, it } from "vitest";
import * as path from "path";

import { AgentLoop } from "../agent/agent-loop";
import { ToolRegistry } from "../tools/tool-registry";

const WS = path.resolve(path.sep + "tmp", "mofang-facts-ws");

/** 用最小桩件构造 AgentLoop：只测事实清单构造，不触发任何 LLM 调用 */
function makeLoop(): any {
  return new AgentLoop({
    provider: { chat: async function* () { yield { content: "" }; } } as never,
    toolRegistry: new ToolRegistry(),
    model: "test-model",
    workspacePath: WS,
    sessionId: "facts-1",
  } as never);
}
function toolFact(i: number) {
  return {
    id: `tc-${i}`,
    toolName: "bash",
    request: { command: `npm run step-${i}` },
    response: { success: true, output: `out-${i}` },
    status: "success" as const,
    durationMs: 1000,
    timestamp: "2026-10-30T00:00:00.000Z",
  };
}

describe("#186 轮末总结事实清单", () => {
  it("30 次工具调用全部进入清单（不按条数丢）", () => {
    const loop = makeLoop();
    loop.roundToolFacts = Array.from({ length: 30 }, (_, i) => toolFact(i + 1));

    const text: string = loop.buildRoundFactsText();

    expect(text).toContain("共 30 次");
    expect(text).toContain("1. [成功] bash");
    expect(text).toContain("30. [成功] bash");
    for (let i = 1; i <= 30; i++) expect(text).toContain(`npm run step-${i}`);
  });

  it("预算不够时才压缩：超长输出保留首尾并标注压缩量", () => {
    const loop = makeLoop();
    loop.roundToolFacts = [
      {
        ...toolFact(1),
        response: {
          success: true,
          output: "HEAD".repeat(500) + "MIDDLE".repeat(500) + "TAIL".repeat(500),
        },
      },
    ];

    const text: string = loop.buildRoundFactsText(2000);

    expect(text).toContain("HEAD");
    expect(text).toContain("TAIL");
    expect(text).toMatch(/中段 \d+ 字已压缩/);
  });

  it("失败与超时保留错误原因，并标注所属步骤", () => {
    const loop = makeLoop();
    loop.roundToolFacts = [
      { ...toolFact(1), status: "error" as const, response: { success: false, output: "", error: "EACCES" } },
      { ...toolFact(2), status: "timeout" as const, response: { success: false, output: "", error: "超时 30s" } },
    ];
    loop.roundToolStepTitles.set("tc-1", "写入配置");

    const text: string = loop.buildRoundFactsText();

    expect(text).toContain("失败 2 次");
    expect(text).toContain("错误：EACCES");
    expect(text).toContain("错误：超时 30s");
    expect(text).toContain("步骤「写入配置」");
  });

  it("计划步骤与文件改动全量列出", () => {
    const loop = makeLoop();
    loop.roundPlan = {
      steps: [
        { description: "读代码", status: "completed" },
        { description: "改代码", status: "failed" },
      ],
    };
    loop.roundFileFacts = [{ path: "src/a.ts", operation: "modify", additions: 12, deletions: 3 }];

    const text: string = loop.buildRoundFactsText();

    expect(text).toContain("1. [completed] 读代码");
    expect(text).toContain("2. [failed] 改代码");
    expect(text).toContain("- 修改 src/a.ts +12 −3");
  });

  it("预算充足时不压缩任何输出（#187：瓶颈只来自模型窗口）", () => {
    const loop = makeLoop();
    loop.roundToolFacts = [
      { ...toolFact(1), response: { success: true, output: "A".repeat(5000) + "END" } },
    ];

    const text: string = loop.buildRoundFactsText(1_000_000);

    expect(text).not.toContain("已压缩");
    expect(text.length).toBeGreaterThan(5000);
  });

  it("预算不足时逐档收紧，但每一条调用都还在（#187）", () => {
    const loop = makeLoop();
    loop.roundToolFacts = Array.from({ length: 20 }, (_, i) => ({
      ...toolFact(i + 1),
      response: { success: true, output: "L".repeat(3000) },
    }));

    const budget = 9000;
    const text: string = loop.buildRoundFactsText(budget);

    expect(text.length).toBeLessThanOrEqual(budget);
    expect(text).toContain("共 20 次");
    expect(text).toContain("1. [成功] bash");
    expect(text).toContain("20. [成功] bash");
  });

  it("maxTurns=0 表示不限制，且热更新保留 0（#187）", () => {
    const loop = new AgentLoop({
      provider: { chat: async function* () { yield { content: "" }; } } as never,
      toolRegistry: new ToolRegistry(),
      model: "test-model",
      workspacePath: WS,
      sessionId: "facts-2",
      maxTurns: 0,
    } as never) as any;

    expect(loop.turnLimit()).toBe(Number.POSITIVE_INFINITY);
    loop.setMaxTurns(0);
    expect(loop.maxTurns).toBe(0);
    loop.setMaxTurns(50);
    expect(loop.turnLimit()).toBe(50);
  });

  it("本轮仍在运行时拒绝单步重跑（#188：避免两条执行流共用文件改动缓冲）", async () => {
    const loop = makeLoop();
    loop.state = { turns: 1, maxTurns: 30, status: "acting" };

    const gen = loop.runSingleTool("bash", { command: "echo hi" });
    const first = await gen.next();

    expect((first.value as any).type).toBe("error");
    expect(String((first.value as any).message)).toContain("正在执行本轮任务");
    expect((await gen.next()).done).toBe(true);
  });

  it("#189 空转检测：同一调用连续 6 轮才收尾，有文件改动即归零", () => {
    const loop = makeLoop();

    // 重复同一调用、无文件改动 → 累计；第 6 次触顶
    loop.lastToolSignature = "bash:{}";
    loop.noProgressTurns = 5;
    expect(loop.noteTurnProgress("bash:{}", true, false)).toBe(true);

    // 有文件改动 → 归零
    loop.noProgressTurns = 5;
    expect(loop.noteTurnProgress("write:{}", true, true)).toBe(false);
    expect(loop.noProgressTurns).toBe(0);

    // 工具全失败、且换了签名 → 也算无进展
    loop.lastToolSignature = "a";
    expect(loop.noteTurnProgress("b", false, false)).toBe(false);
    expect(loop.noProgressTurns).toBe(1);
  });
});
