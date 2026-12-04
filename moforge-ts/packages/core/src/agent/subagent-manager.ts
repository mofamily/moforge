/**
 * 子代理管理者（功能 D）。
 *
 * 负责子代理的注册 / 启动 / 回收，维护 Map<taskId, SubAgent>。
 * 复用 AgentRegistry.acquire（以 `subagent:<taskId>` 为 key）创建「弱化」AgentLoop，
 * 子代理后台异步运行，完成时回调 parent.resumeFromSubagent 唤醒挂起的主代理
 * （复用 HITL 同源的 generator 挂起-唤醒机制，详见 agent-loop.ts）。
 *
 * 详见 docs/design/子代理架构详细设计 2026-09-28.md §5。
 */

import { AgentRegistry, SingleAgentRegistry } from "./agent-registry";
import type { AgentLoop } from "./agent-loop";
import { AgentLoop as AgentLoopClass } from "./agent-loop";
import { ToolRegistry } from "../tools/tool-registry";
import { buildSubagentSuffix } from "../prompts/system-prompt";
import { SubAgent } from "./subagent";
import type { SubagentTask, SubagentResult } from "./subagent-types";

/** 子代理禁用工具：不面向用户（ask_user）、不可递归委派 */
const BLOCKED_TOOLS = new Set(["ask_user"]);

export interface SubagentEntry {
  sub: SubAgent;
  status: "pending" | "running" | "done" | "failed";
  label: string;
}

export class SubagentManager {
  /** 子代理专用的注册表（与主代理目录级注册表隔离，短生命周期） */
  private registry: AgentRegistry = new SingleAgentRegistry();
  private entries = new Map<string, SubagentEntry>();

  /**
   * 派发一个子代理任务：构建受限工具集并借 AgentRegistry 取得/创建弱化 AgentLoop，后台运行。
   *
   * @param task 子任务描述（goal / 允许工具 / 工作区等）
   * @param parent 委派方（主代理）AgentLoop 实例，用于复用 provider / 工具集 / 模型，并在完成时回调唤醒
   * @returns 子任务 id
   */
  spawn(task: SubagentTask, parent: AgentLoop): string {
    const taskId = task.taskId;
    // 构建受限工具集：继承父代理工具，过滤 dangerous（安全护栏：子代理绝不可执行高危操作）与禁用项
    const parentReg = parent.getToolRegistry();
    const subRegistry = new ToolRegistry();
    for (const name of parentReg.listNames()) {
      if (BLOCKED_TOOLS.has(name)) continue;
      const tool = parentReg.get(name);
      if (!tool) continue;
      if (tool.riskLevel === "dangerous") continue;
      try {
        subRegistry.register(tool);
      } catch {
        /* 忽略重复 / 异常 */
      }
    }
    const agent = this.registry.acquire("subagent:" + taskId, {
      cacheKey: "subagent:" + taskId,
      factory: () =>
        new AgentLoopClass({
          provider: parent.getProvider(),
          toolRegistry: subRegistry,
          model: parent.getModel(),
          workspacePath: task.workspacePath || parent.getWorkspacePath(),
          // #187：`??` 而非 `||`——子代理默认 8 轮兜底，但调用方显式传 0 时表示不限制，不能被吞成 8
          maxTurns: task.maxTurns ?? 8,
          supervision: "off",
          permissionPreset: "autonomous",
          // #171：子代理的 AgentEvent 只取 text/error，interrupt 会被丢弃 → 无人能答授权卡
          interruptCapable: false,
          // 功能 D：注入子代理专属 system prompt 后缀（限定角色/目标/不面向用户/不执行高危操作）
          systemPromptSuffix: buildSubagentSuffix(task, parent.getModel()),
          // 不引入 RAG / 上下文编排器：子代理保持短上下文（§3 角色划分）
        }),
    });
    const sub = new SubAgent(agent, task);
    this.entries.set(taskId, { sub, status: "pending", label: task.description });
    // 后台运行，不阻塞主代理
    void this.runAndCollect(taskId, parent);
    return taskId;
  }

  private async runAndCollect(taskId: string, parent: AgentLoop): Promise<void> {
    const entry = this.entries.get(taskId);
    if (!entry) return;
    entry.status = "running";
    let result: SubagentResult;
    try {
      result = await entry.sub.run();
    } catch (err) {
      result = {
        taskId,
        success: false,
        summary: `子任务「${entry.label}」执行异常`,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    entry.status = result.success ? "done" : "failed";
    // 唤醒挂起的主代理（注入结果并 resolve 等待 Promise）
    try {
      parent.resumeFromSubagent(taskId, result);
    } catch {
      /* 父代理可能已结束，忽略 */
    }
    // 释放子代理占用的 AgentLoop 实例
    this.release(taskId);
  }

  /** 取某子代理当前状态（可观测性 / 调试） */
  getStatus(taskId: string): SubagentEntry["status"] | undefined {
    return this.entries.get(taskId)?.status;
  }

  /** 释放某子代理占用的 AgentLoop 实例 */
  release(taskId: string): void {
    this.registry.release("subagent:" + taskId);
    this.entries.delete(taskId);
  }
}

/** 单例：子代理生命周期由全局管理者统一调度（跨步骤共享回收逻辑） */
export const subagentManager = new SubagentManager();
