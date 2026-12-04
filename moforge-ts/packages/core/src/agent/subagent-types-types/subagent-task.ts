/**
 * SubagentTask 类型。
 *
 * 由 code-style-ts 从 `subagent-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface SubagentTask {
  /** 全局唯一任务 id（回传锚点，executePlan 派发时生成） */
  taskId: string;
  /** 步骤标题（用于前端卡片展示与日志） */
  description: string;
  /** 给子代理的具体目标/指令（含必要的上下文片段） */
  goal: string;
  /**
   * 允许子代理使用的工具名白名单；为空时由管理者按 riskLevel 过滤（排除 dangerous）。
   * 始终排除 ask_user（子代理不面向用户）与递归委派类工具。
   */
  allowedTools?: string[];
  /** 子代理最大推理轮次（默认 8，防失控） */
  maxTurns?: number;
  /** 追加到子代理 system prompt 的后缀（如「只做检索，不要修改文件」） */
  systemPromptSuffix?: string;
  /** 子代理工作区（默认继承主代理 workspacePath） */
  workspacePath?: string;
  /** 锚定的父步骤 id（便于前端关联展示） */
  parentStepId?: string;
}

/** 子代理执行结果（回传主代理前已做摘要压缩，避免撑爆主代理上下文） */
