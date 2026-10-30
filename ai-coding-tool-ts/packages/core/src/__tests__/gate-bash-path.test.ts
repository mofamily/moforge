/**
 * gateBashPath 运行时行为测试（#169/#171/#176 的最复杂新增面）。
 *
 * 创建于 2026-10-18。此前只靠 tsc 与静态阅读保证正确性——但这条链路上有
 * 「async generator 委托同步 generator」「中断事件下发后等待 resolve」「会话级
 * 拒绝表」三处只有跑起来才会暴露的问题，必须真正执行一次。
 */
import { describe, expect, it } from "vitest";
import * as path from "path";

import { AgentLoop } from "../agent/agent-loop";
import { ToolRegistry } from "../tools/tool-registry";
import { guardBashCommand } from "../security/bash-path-guard";

const WS = path.resolve(path.sep + "tmp", "mofang-gate-ws");

/** 用最小桩件构造 AgentLoop：只关心门的行为，不触发任何 LLM 调用 */
function makeLoop(overrides: Record<string, unknown> = {}) {
  return new AgentLoop({
    provider: { chat: async function* () { yield { content: "" }; } } as never,
    toolRegistry: new ToolRegistry(),
    model: "test-model",
    workspacePath: WS,
    sessionId: "gate-1",
    ...overrides,
  } as never);
}

/** 跑完整个门：收集 yield 出来的事件，拿到 return 值 */
async function drain(gen: AsyncGenerator<Record<string, unknown>, boolean, unknown>) {
  const events: Array<Record<string, unknown>> = [];
  let r = await gen.next();
  while (!r.done) {
    events.push(r.value as Record<string, unknown>);
    r = await gen.next();
  }
  return { events, ret: r.value };
}

/**
 * 驱动一次「弹卡 → 用户应答」的完整往返。
 *
 * async generator 的语义是：yield 之后要等**下一次 next() 调用**才继续执行，
 * 而 awaitInterrupt 是在 yield 之后才把 interruptId 登记进 pendingInterrupts。
 * 所以必须先把 next() 发出去、等一记微任务让登记生效，再调 resolveInterrupt ——
 * 否则 resolveInterrupt 会因为「id 尚未注册」返回 false（生产环境里人点击不可能这么快，
 * 但这条时序本身值得被测试固定住）。
 */
async function answerOnce(
  gen: AsyncGenerator<Record<string, unknown>, boolean, unknown>,
  loop: AgentLoop,
  resp: unknown,
): Promise<{ verdict: boolean; events: Array<Record<string, unknown>> }> {
  const events: Array<Record<string, unknown>> = [];
  const first = await gen.next();
  if (first.done) throw new Error("门未下发授权卡就直接结束了");
  events.push(first.value as Record<string, unknown>);
  expect(events[0].type).toBe("interrupt");

  // 这一次 next() 让 awaitInterrupt 完成登记；拒绝分支还会再 yield 一条 tool_end，
  // 所以这里要一路抽干，最后拿到的才是门的结论值。
  const rest = gen.next();
  await Promise.resolve();
  await Promise.resolve();
  const resolved = (loop as unknown as {
    resolveInterrupt(id: string, r: unknown): boolean;
  }).resolveInterrupt((events[0].interruptId as string), resp);
  expect(resolved).toBe(true);

  let r = await rest;
  while (!r.done) {
    events.push(r.value as Record<string, unknown>);
    r = await gen.next();
  }
  return { verdict: r.value, events };
}

const gate = (loop: AgentLoop, command: string, toolCallId = "tc-1") =>
  (loop as unknown as {
    gateBashPath(
      toolName: string,
      params: Record<string, unknown>,
      stepId?: string,
      planId?: string,
      toolCallId?: string,
      extraSink?: unknown[],
    ): AsyncGenerator<Record<string, unknown>, boolean, unknown>;
  }).gateBashPath("bash", { command }, undefined, undefined, toolCallId, undefined);

describe("gateBashPath", () => {
  it("凭据路径：硬拒、不产生授权卡", async () => {
    const loop = makeLoop({ sessionId: "gate-protected" });
    const { events, ret } = await drain(gate(loop, "cat .env"));
    expect(ret).toBe(false);
    expect(events.some((e) => e.type === "interrupt")).toBe(false);
    const end = events.find((e) => e.type === "tool_end");
    expect((end?.result as { error?: string }).error).toContain("受保护凭据路径");
  });

  it("autonomous 档：越界路径快速拒绝而不是挂起", async () => {
    const loop = makeLoop({ sessionId: "gate-auto", permissionPreset: "autonomous" });
    const { events, ret } = await drain(gate(loop, "cat ../x.txt"));
    expect(ret).toBe(false);
    expect(events.some((e) => e.type === "interrupt")).toBe(false);
    expect(JSON.stringify(events)).toContain("全自动档");
  });

  it("无应答通道（CLI / 子代理）：同样快速拒绝", async () => {
    const loop = makeLoop({ sessionId: "gate-cli", interruptCapable: false });
    const { events, ret } = await drain(gate(loop, "cat ../x.txt"));
    expect(ret).toBe(false);
    expect(events.some((e) => e.type === "interrupt")).toBe(false);
    expect(JSON.stringify(events)).toContain("没有中断应答通道");
  });

  it("Web 档：下发授权卡，批准后放行且 allowlist 真的生效", async () => {
    const loop = makeLoop({ sessionId: "gate-approve" });
    const gen = gate(loop, "cat ../x.txt");
    // 用户在卡上点「允许」
    const { verdict } = await answerOnce(gen, loop, { kind: "confirm", approved: true });
    expect(verdict).toBe(true);

    // 门放行之后，工具侧兜底必须命中同一份会话 allowlist（否则会二次拦截）
    expect(guardBashCommand("cat ../x.txt", WS, "gate-approve").ok).toBe(true);
    // 其它会话不受影响
    expect(guardBashCommand("cat ../x.txt", WS, "gate-other").ok).toBe(false);
  });

  it("用户拒绝：回填失败并记入会话拒绝表，第二次不再弹卡", async () => {
    const loop = makeLoop({ sessionId: "gate-reject" });
    const gen = gate(loop, "cat ../y.txt");
    const { verdict, events } = await answerOnce(gen, loop, {
      kind: "confirm",
      approved: false,
      reason: "不需要",
    });
    expect(verdict).toBe(false);
    expect(events.some((e) => e.type === "tool_end")).toBe(true);

    // 第二次：不应再有 interrupt（避免 LLM 重试时反复弹卡）
    const second = await drain(gate(loop, "cat ../y.txt"));
    expect(second.ret).toBe(false);
    expect(second.events.some((e) => e.type === "interrupt")).toBe(false);
    expect(JSON.stringify(second.events)).toContain("不再重复询问");
  });

  it("工作目录内命令：直接放行，零事件", async () => {
    const loop = makeLoop({ sessionId: "gate-ok" });
    const { events, ret } = await drain(gate(loop, "npm run build"));
    expect(ret).toBe(true);
    expect(events).toHaveLength(0);
  });

  it("非 bash 工具：门直接放行（不干扰其它工具）", async () => {
    const loop = makeLoop({ sessionId: "gate-other-tool" });
    const gen = (loop as unknown as {
      gateBashPath(t: string, p: Record<string, unknown>): AsyncGenerator<unknown, boolean, unknown>;
    }).gateBashPath("read_file", { path: "a.txt" });
    const r = await gen.next();
    expect(r.done).toBe(true);
    expect(r.value).toBe(true);
  });


  it("#179 响应比登记先到时不丢，登记后立即消费", async () => {
    const loop = makeLoop({ sessionId: "gate-early" }) as unknown as {
      resolveInterrupt(id: string, resp: unknown): boolean;
      awaitInterrupt(id: string, stepId?: string): Promise<unknown>;
    };
    // 此刻还没有任何中断在等：响应先到
    expect(loop.resolveInterrupt("it_early_1", { kind: "confirm", approved: true })).toBe(false);
    // 随后才登记：应立刻拿到暂存响应，而不是白等到超时（旧实现返回 false 后就把响应丢了）
    const resp = await loop.awaitInterrupt("it_early_1");
    expect(resp).toEqual({ kind: "confirm", approved: true });
  });
});
