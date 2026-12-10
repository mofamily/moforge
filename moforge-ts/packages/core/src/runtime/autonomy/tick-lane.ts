/**
 * 心跳车道：自主轮执行内核（design.md §6，审计修正后为自研 mini ReAct 循环）。
 *
 * 不复用 AgentLoop 的理由（agent-service.ts:1617 注册表硬约束 + HITL 深耦合）：
 * 心跳轮是无会话持久化、无审批、只读工具、最多 6 轮的受限通道。
 * 复用面：provider.chat 流式协议 / ToolRegistry 执行 / Message+ChatOptions 类型——全部只读复用。
 */
import type { Message } from "../../types/llm/message";
import type { ChatChunk } from "../../types/llm/chat-chunk";
import type { ToolCall } from "../../types/llm/tool-call";
import type { LLMProvider } from "../../types/llm";
import type { AutonomyDeps, TickGoalAssessment, TickTurnResult, TickVerdict } from "../../types/autonomy.types";
import {
  AUTONOMY_SESSION_ID,
  LOG_SCOPE,
  TICK_INPUT_PREFIX,
  TICK_VERDICT_MARKER_PREFIX,
  TICK_VERDICT_MARKER_SUFFIX,
} from "./constants";
import { listTickModels } from "./model-routing";
import {
  buildBoundaryCard,
  buildCapabilityCard,
  buildTickHandlingSection,
  buildTickUserContent,
} from "./prompts/tick-handling";
import type { AutonomyStore } from "./store";
import type { AutonomyBudget } from "./budget";

/** 心跳轮宿主（index.ts 组装；与调度器解耦） */
export interface TickLaneHost {
  deps: AutonomyDeps;
  store: AutonomyStore;
  budget: AutonomyBudget;
}

/** 心跳轮运行参数（来自模块配置） */
export interface TickRunOptions {
  watchdogMs: number;
  maxTickTurns: number;
  freeProviderPrefix: string;
}

/** 解析轮末自评注释（REQ-D1）：缺失/畸形一律 none，绝不抛错；goal 评估字段畸形整体丢弃 */
export function parseTickVerdict(text: string): TickVerdict {
  const idx = text.lastIndexOf(TICK_VERDICT_MARKER_PREFIX);
  if (idx < 0) return { value: "none", reason: "未输出自评标记" };
  const end = text.indexOf(TICK_VERDICT_MARKER_SUFFIX, idx);
  if (end < 0) return { value: "none", reason: "自评标记未闭合" };
  try {
    const parsed = JSON.parse(text.slice(idx + TICK_VERDICT_MARKER_PREFIX.length, end)) as {
      value?: string;
      reason?: string;
      goal?: unknown;
    };
    const value = parsed.value === "high" || parsed.value === "low" ? parsed.value : "none";
    return { value, reason: String(parsed.reason ?? "").slice(0, 200), goal: sanitizeGoalAssessment(parsed.goal) };
  } catch {
    return { value: "none", reason: "自评 JSON 解析失败" };
  }
}

/** 清洗目标评估字段（M4）：id 必填、progress 截断、nextCheckMinutes 钳制 1-1440；非法整体丢弃 */
function sanitizeGoalAssessment(raw: unknown): TickGoalAssessment | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const g = raw as { id?: unknown; progress?: unknown; done?: unknown; nextCheckMinutes?: unknown };
  const id = typeof g.id === "string" ? g.id.trim().slice(0, 64) : "";
  if (!id) return undefined;
  const nextRaw = Number(g.nextCheckMinutes);
  return {
    id,
    progress: typeof g.progress === "string" ? g.progress.trim().slice(0, 300) : "",
    done: g.done === true,
    nextCheckMinutes: Number.isFinite(nextRaw) && nextRaw >= 1 && nextRaw <= 1440 ? Math.floor(nextRaw) : null,
  };
}

/** 剥离自评标记后的对外文本（note 落库用） */
function stripVerdictMarker(text: string): string {
  const idx = text.lastIndexOf(TICK_VERDICT_MARKER_PREFIX);
  if (idx < 0) return text.trim();
  return text.slice(0, idx).trim();
}

/** 消费流式 chunk：内容累积 + 取最后一次聚合 toolCalls 状态 + 用量（chat-chunk.ts 契约） */
async function consumeChunks(chunks: AsyncIterable<ChatChunk>): Promise<{
  text: string;
  toolCalls: ToolCall[];
  promptTokens?: number;
  completionTokens?: number;
}> {
  let text = "";
  let toolCalls: ToolCall[] = [];
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  for await (const chunk of chunks) {
    if (chunk.content) text += chunk.content;
    if (chunk.toolCalls && chunk.toolCalls.length > 0) toolCalls = chunk.toolCalls;
    if (chunk.usage) {
      promptTokens = chunk.usage.promptTokens ?? promptTokens;
      completionTokens = chunk.usage.completionTokens ?? completionTokens;
    }
  }
  return { text, toolCalls, promptTokens, completionTokens };
}

interface ReActLoopResult {
  text: string;
  turns: number;
  toolCallsCount: number;
  promptTokens?: number;
  completionTokens?: number;
}

export class TickLane {
  constructor(private readonly host: TickLaneHost) {}

  /**
   * 执行一轮心跳（REQ-A3~A6）。watchdog 用 AbortController + setTimeout，
   * 超时 abort 流式请求后按 watchdog 状态落库，异常绝不抛出到调度器之外（REQ-A6）。
   */
  async runTick(reason: string, options: TickRunOptions): Promise<TickTurnResult> {
    const startedAt = new Date();
    const tickId = this.host.store.newId();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort("watchdog timeout"), options.watchdogMs);
    try {
      return await this.executeTurn(tickId, reason, options, abort.signal, startedAt);
    } finally {
      clearTimeout(timer);
    }
  }

  private async executeTurn(
    tickId: string,
    reason: string,
    options: TickRunOptions,
    signal: AbortSignal,
    startedAt: Date,
  ): Promise<TickTurnResult> {
    const { deps, store } = this.host;
    const finish = (status: TickTurnResult["status"], fields: Partial<TickTurnResult>): TickTurnResult => ({
      tickId,
      reason,
      providerId: null,
      model: null,
      turns: 0,
      toolCalls: 0,
      text: "",
      verdict: { value: "none", reason: "" },
      durationMs: Date.now() - startedAt.getTime(),
      status,
      ...fields,
    });

    const toolNames = deps.toolRegistry.listNames();

    // 候选链逐个尝试（M4 加固）：上游 401/网络失败换下一个 provider，单通道挂掉不再让整轮 error。
    // 每次候选都重建 messages（runReActLoop 会向数组追加 tool 消息，复用会污染下一候选上下文）；
    // watchdog 已中止（signal.aborted）不重试——超时属于整体轮预算，换通道也一样来不及。
    let abortedNow = false;
    let lastError: { status: "error" | "watchdog"; message: string } | null = null;
    for (const selection of await listTickModels(options.freeProviderPrefix, deps.logger)) {
      if (signal.aborted) {
        abortedNow = true;
        break;
      }
      try {
        const messages = await this.buildMessages(toolNames);
        const loop = await this.runReActLoop(selection, messages, options.maxTickTurns, signal, toolNames);
        const verdict = parseTickVerdict(loop.text);
        this.applyGoalAssessment(verdict.goal);
        const ok = finish("ok", {
          providerId: selection.providerId,
          model: selection.model,
          turns: loop.turns,
          toolCalls: loop.toolCallsCount,
          text: stripVerdictMarker(loop.text),
          verdict,
        });
        this.persist(ok, startedAt, loop.promptTokens, loop.completionTokens);
        return ok;
      } catch (err) {
        const message = String((err as Error)?.message ?? err);
        lastError = { status: signal.aborted ? "watchdog" : "error", message };
        deps.logger.warn(LOG_SCOPE, `心跳候选 ${selection.providerId}（${selection.model}）失败，尝试下一个`, err);
      }
    }

    const failed = finish(abortedNow || signal.aborted ? "watchdog" : "error", {
      error: lastError?.message ?? "候选链为空或已中止",
    });
    this.persist(failed, startedAt);
    deps.logger.warn(LOG_SCOPE, `心跳轮未正常完成（status=${failed.status}）`, lastError?.message);
    return failed;
  }

  /**
   * 目标评估回写（M4，REQ-G2）：只命中当前活跃清单里的 id（防幻觉改写其他目标）；
   * done → 状态收口为 done；progress → 追加时间戳行进 progress_log；未 done 且给了
   * nextCheckMinutes → 排 next_check_at（调度器据它精确唤醒，REQ-A7）。
   * 回写失败不影响心跳轮结论（REQ-A6 精神：失败是信息，不是终止）。
   */
  private applyGoalAssessment(assessment?: TickGoalAssessment): void {
    if (!assessment) return;
    try {
      const goals = this.host.store.activeGoalsForTick(50);
      if (!goals.some((g) => g.id === assessment.id)) {
        this.host.deps.logger.warn(LOG_SCOPE, `目标评估的 id 不在活跃清单（${assessment.id}），已忽略`);
        return;
      }
      const now = new Date();
      const patch: { status?: "done"; progressAppend?: string; nextCheckAt?: string | null } = {};
      if (assessment.done) patch.status = "done";
      if (assessment.progress) patch.progressAppend = `\n[${now.toLocaleString("sv-SE")}] ${assessment.progress}`;
      if (!assessment.done && assessment.nextCheckMinutes !== null) {
        patch.nextCheckAt = new Date(now.getTime() + assessment.nextCheckMinutes * 60_000).toISOString();
      }
      if (Object.keys(patch).length === 0) return;
      const hit = this.host.store.updateGoal(assessment.id, patch);
      if (hit) {
        this.host.deps.logger.info(LOG_SCOPE, `目标 ${assessment.id} 已回写（${assessment.done ? "收口 done" : "进展/排期"}）`);
      }
    } catch (err) {
      this.host.deps.logger.warn(LOG_SCOPE, "目标评估回写失败（不影响心跳轮）", err);
    }
  }

  /** 心跳消息组装：基底提示词（复用 buildSystemPrompt）+ TICK 段追加 + 一行 TICK 输入与极小上下文 */
  private async buildMessages(toolNames: string[]): Promise<Message[]> {
    const { deps, store, budget } = this.host;
    const basePrompt = await deps.getBaseSystemPrompt();
    const system: Message = { role: "system", content: `${basePrompt}\n${buildTickHandlingSection()}` };
    const snap = budget.snapshot();
    const user: Message = {
      role: "user",
      content: buildTickUserContent({
        tickLine: `${TICK_INPUT_PREFIX}${new Date().toLocaleString("sv-SE")}`,
        recentNotes: store.recentTickNotes(3),
        // 活跃目标带 id（M4）：模型按 id 回写进展，回写按 id 命中
        activeGoals: store.activeGoalsForTick().map((g) => {
          const progress = g.progressLog ? `（进展：${g.progressLog.slice(-200)}）` : "";
          return `- (${g.id}) ${g.statement}${progress}`;
        }),
        capabilityCard: buildCapabilityCard(toolNames),
        boundaryCard: buildBoundaryCard({
          quietHours: snap.quietHours,
          budgetLeft: Math.max(0, snap.budget - snap.usedToday),
        }),
        budgetSnapshot: `${snap.usedToday}/${snap.budget}`,
      }),
    };
    return [system, user];
  }

  /** mini ReAct：最多 maxTurns 轮工具循环；纯文本即终止。工具执行结果作为 tool 消息回填 */
  private async runReActLoop(
    selection: { provider: LLMProvider; model: string },
    messages: Message[],
    maxTurns: number,
    signal: AbortSignal,
    toolNames: string[],
  ): Promise<ReActLoopResult> {
    const registry = this.host.deps.toolRegistry;
    const context = { workspacePath: this.host.deps.workspacePath, sessionId: AUTONOMY_SESSION_ID, signal };
    let turns = 0;
    let toolCallsCount = 0;
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;

    for (let turn = 0; turn < maxTurns; turn += 1) {
      turns += 1;
      const chunks = selection.provider.chat(messages, {
        model: selection.model,
        tools: registry.getDefinitions(),
        stream: true,
        signal,
      });
      const out = await consumeChunks(chunks);
      promptTokens = out.promptTokens ?? promptTokens;
      completionTokens = out.completionTokens ?? completionTokens;
      if (out.toolCalls.length === 0) {
        return { text: out.text, turns, toolCallsCount, promptTokens, completionTokens };
      }
      messages.push({ role: "assistant", content: out.text || "", tool_calls: out.toolCalls });
      for (const call of out.toolCalls) {
        toolCallsCount += 1;
        const resultText = await this.safeExecute(registry, call, context, toolNames);
        messages.push({ role: "tool", content: resultText, tool_call_id: call.id, name: call.function.name });
      }
    }
    return {
      text: `（工具循环达上限 ${maxTurns} 轮，强制收尾）`,
      turns,
      toolCallsCount,
      promptTokens,
      completionTokens,
    };
  }

  /** 工具执行兜底：任何异常转为可读错误回填模型（REQ-A6 精神——失败是信息，不是终止） */
  private async safeExecute(
    registry: {
      execute(
        name: string,
        params: Record<string, unknown>,
        context: unknown,
      ): Promise<{ success: boolean; output: string; error?: string }>;
    },
    call: ToolCall,
    context: unknown,
    toolNames: string[],
  ): Promise<string> {
    if (!toolNames.includes(call.function.name)) {
      // REQ-E3：白名单外工具自动跳过并记录（结构性保证：白名单注册表本就不含，双保险）
      return `工具 "${call.function.name}" 不在心跳轮白名单内，已跳过。`;
    }
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
    } catch {
      return `工具参数 JSON 解析失败：${String(call.function.arguments).slice(0, 200)}`;
    }
    try {
      const result = await registry.execute(call.function.name, params, context);
      return result.success ? result.output : `工具执行失败：${result.error ?? "未知错误"}`;
    } catch (err) {
      return `工具执行异常：${String((err as Error)?.message ?? err)}`;
    }
  }

  private persist(
    result: TickTurnResult,
    startedAt: Date,
    promptTokens?: number,
    completionTokens?: number,
  ): void {
    // 用量暂存于 note 尾部结构化段（M5 起入独立列；避免 M1 改表）
    const usage = promptTokens ? `usage:in=${promptTokens},out=${completionTokens ?? 0}` : "";
    this.host.store.insertTickRun({
      id: result.tickId,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      reason: result.reason,
      providerId: result.providerId,
      model: result.model,
      turns: result.turns,
      toolCalls: result.toolCalls,
      verdictValue: result.verdict.value,
      verdictReason: result.verdict.reason,
      note: `${result.text.slice(0, 1800)}${usage ? `\n${usage}` : ""}`,
      durationMs: result.durationMs,
      status: result.status,
    });
  }
}
