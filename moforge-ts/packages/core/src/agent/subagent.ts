/**
 * 弱化子代理（功能 D）。
 *
 * 包装一个用「受限配置」实例化的 AgentLoop，独立跑完单一步骤后回传压缩结果。
 * 与主代理的差异（来自子代理架构设计 §3 角色划分）：
 *  - 更小 maxTurns（防失控）；
 *  - 限定工具集（管理者按 riskLevel 过滤掉 dangerous，并排除 ask_user）；
 *  - HITL 关闭（supervision='off'），不面向用户；
 *  - 不共享主代理长上下文，仅接收本任务的 goal + 必要片段；
 *  - 不可再委派（深度上限 1，防止递归爆炸）。
 */

import type { AgentLoop } from "./agent-loop";
import type { SubagentTask, SubagentResult } from "./subagent-types";

/** 子代理结果压缩上限（字符），避免长输出撑爆主代理上下文（§4.2） */
const SUMMARY_MAX = 1500;

export class SubAgent {
  private agent: AgentLoop;
  private task: SubagentTask;

/**
 * 构造子代理：包装一个按「受限配置」实例化的 AgentLoop，独立执行单一步骤。
 * @param agent 已限制 maxTurns / 工具集 / supervision='off' 的 AgentLoop 实例
 * @param task 待执行的子任务（含 taskId / goal / 描述 / 委派深度上限）
 */
  constructor(agent: AgentLoop, task: SubagentTask) {
    this.agent = agent;
    this.task = task;
  }

  /**
   * 运行子代理直至完成，收集输出并压缩为 SubagentResult。
   * 消费 agent.run() 的 AgentEvent 流：累积 text、捕获 error、在 done 时收尾。
   */
  async run(): Promise<SubagentResult> {
    const taskId = this.task.taskId;
    const parts: string[] = [];
    let errored = false;
    let errorText = "";
    try {
      for await (const ev of this.agent.run(this.task.goal)) {
        if (ev.type === "text") {
          parts.push(ev.content);
        } else if (ev.type === "error") {
          errored = true;
          errorText = ev.message;
        }
        // 子代理内部的 tool_start/tool_end/thinking 等事件不向上透传，
        // 主代理仅通过 subagent_status 事件掌握宏观进度即可。
      }
    } catch (err) {
      errored = true;
      errorText = err instanceof Error ? err.message : String(err);
    }
    const raw = parts.join("\n").trim();
    const summary = this.compress(raw, errored ? errorText : undefined);
    return {
      taskId,
      success: !errored,
      summary,
      error: errored ? errorText || "子代理执行异常" : undefined,
    };
  }

  /** 结果压缩：仅保留「做了什么 / 关键产出 / 错误」，避免长输出撑爆主代理上下文（§4.2） */
  private compress(raw: string, error?: string): string {
    if (error) {
      return `子任务「${this.task.description}」执行失败：${error}`.slice(0, 800);
    }
    if (!raw) {
      return `子任务「${this.task.description}」已完成（无文本产出）。`;
    }
    const body = raw.length > SUMMARY_MAX ? raw.slice(0, SUMMARY_MAX) + "\n…(已截断)" : raw;
    return `子任务「${this.task.description}」结果：\n${body}`;
  }
}
