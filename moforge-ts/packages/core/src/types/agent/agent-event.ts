/**
 * Agent event。
 *
 * 导出符号：AgentEvent。
 */
import type { ContentBlock } from "../llm";
import type { LLMRequestMeta } from "../llm";
import type { RiskLevel } from "../tool";
import type { ToolResult } from "../tool";
import type { TaskPlanStep } from "./task-plan-step";
import type { TaskSummary } from "./task-summary";
import type { TraceEntry } from "./trace-entry";
import type { AskResolvedItem } from "./ask-resolved-item";
import type { InterruptQuestion } from "./interrupt-question";

/**
 * Agent 循环事件流（core → 前端的核心协议）。
 *
 * 覆盖文本 / 工具调用生命周期、中断（HITL）、计划步骤、思考推理、轨迹、成本、子代理等。
 * 新增事件类型务必同步前端渲染与协议预留注释（§5.1.1）。
 */
export type AgentEvent =
  | { type: "text"; content: string }
  | {
      type: "tool_start";
      toolCallId: string;
      toolName: string;
      params: Record<string, unknown>;
      riskLevel: RiskLevel;
      requiresApproval: boolean;
    }
  | { type: "tool_end"; toolCallId: string; toolName: string; result: ToolResult }
  | { type: "tool_approval_request"; message: string }
  | { type: "error"; message: string }
  | { type: "done"; cancelled?: boolean }
  | {
      type: "context_info";
      metadata: {
        topicsReferenced: string[];
        turnsRetrieved: number[];
        tokenBreakdown: Record<string, number>;
        /** #58:上一轮 LLM 调用的真实用量（Provider 回传 usage 时才有；首轮为 undefined → 前端退回估算口径） */
        measured?: {
          promptTokens: number;
          completionTokens: number;
          cachedTokens?: number;
        };
        /** #58 自适应阈值:估算/实测校准因子 EMA（factor = 真实 prompt / 估算 prompt，samples 为样本数） */
        calibration?: { factor: number; samples: number };
      };
    }
  // Task plan events
  | { type: "task_plan"; planId: string; steps: TaskPlanStep[] }
  | { type: "task_plan_confirm"; planId: string; stepsCount: number }
  | {
      type: "task_step";
      planId: string;
      stepId: string;
      stepIndex: number;
      status: "running" | "completed" | "failed" | "skipped";
      detail?: string;
      result?: string;
      /** 重试次数（0 表示首次尝试，>0 表示第 N 次重试；前端 TaskStepNode 据此展示「重试 N」，L1/§18.6.9） */
      retryCount?: number;
    }
  | { type: "task_pause"; planId: string; stepId: string; reason: string; message: string }
  | { type: "task_done"; planId: string; status?: string; summary?: string | TaskSummary }
  /** 计划动态调整/再拆分：执行中发现需重排步骤时下发（前端合并刷新任务面板） */
  | { type: "plan_resplit"; planId: string; steps: TaskPlanStep[]; reason?: string }
  /** 规划/步骤推理（G1）：phase='plan' 由 Web 在 planner 后产出；phase='step' 由 core 每步 running 时产出（§4.3.5） */
  | {
      type: "thinking";
      phase: "plan" | "step" | "chat";
      stepId?: string;
      content: string;
    }
  /** 统一中断-恢复（HITL，决策①）：confirm/choice/input 共用一条通道（§4.6） */
  | {
      type: "interrupt";
      interruptId: string;
      stepId?: string;
      planId?: string;
      kind: "confirm" | "choice" | "input" | "batch";
      title: string;
      message?: string;
      options?: { id: string; label: string }[];
      allowCustom?: boolean;
      mask?: boolean;
      placeholder?: string;
      riskLevel?: "safe" | "risky" | "dangerous";
      /** 高危影响说明（§4.8）：执行该操作可能的不可逆后果，前端红色/琥珀警示 */
      impact?: string;
      /**
       * #61：待执行工具名（仅 kind="confirm" 的工具授权中断携带）。
       * 前端授权卡据此标题化展示「要执行什么工具」，无需从 title 文本里猜。
       */
      toolName?: string;
      /**
       * #61：待执行工具的完整入参（仅 kind="confirm" 携带）。
       * 前端授权卡据此结构化渲染「将执行的具体命令/参数」，替代此前只塞进 impact 且被截断到 60 字的做法。
       * 注：含密钥类入参由 core 的 filterCredentials 在渲染前脱敏。
       */
      params?: Record<string, unknown>;
      /**
       * #61：从入参中提炼的「关键命令/路径」人类可读摘要（如 bash 的 command、write_file 的 path）。
       * 供授权卡突出显示，避免用户「知道要删除但看不到删除命令是什么」。
       */
      commandPreview?: string;
      /**
       * #61 步骤级授权：当 confirm 中断来自「计划步骤门」（而非单个工具）时携带，
       * 让授权卡在无法给出具体工具命令时，也能结构化展示「这一步要做什么、预期产出、危险等级」。
       * 与 toolName/params/commandPreview 互斥（工具级中断用后者，步骤级中断用本字段）。
       */
      stepPreview?: {
        /** 步骤序号（第几步，从 1 起，供卡片标题化展示） */
        index?: number;
        /** 步骤描述（要做什么） */
        description: string;
        /** 预期产出 */
        expectedOutcome?: string;
        /** 危险等级 */
        safety?: "safe" | "risky" | "dangerous";
      };
      /**
       * 是否允许勾选「记住此授权」（§4.8.2 信任渐进）。
       * 由 core 按当前权限档位裁决下发：balanced 档的写操作为 true；
       * 硬底线（dangerous）、cautious/strict 档、supervision 强监督场景为 false，
       * 前端据此隐藏勾选框，避免出现"勾了却不生效"的假开关。
       */
      allowRemember?: boolean;
      /** 批量问卷（F1）：多题向导，仅 kind="batch" 时存在 */
      questions?: InterruptQuestion[];
      /** 批量题数（F1） */
      total?: number;
    }
  // ---- 协议预留（§5.1.1）：并行 agent 泳道 / 子任务 / 增量参数 / 进度 / 成本停滞 ----
  // 以下事件当前为「协议预留」——core AgentLoop 为单 agent 串行，尚未 emit；
  // 提前把事件类型钉进协议，供后续多 agent / 可观测性扩展时直接使用，避免协议二次分裂。
  /** 嵌套子任务开始（像 Task agent 派生）；depth 为嵌套层级（0=根），parentStepId 锚定父步骤 */
  | {
      type: "subtask_start";
      subtaskId: string;
      parentStepId?: string;
      name: string;
      summary: string;
      depth: number;
    }
  /** 嵌套子任务结束；status 终态 + 可选结果/错误 */
  | {
      type: "subtask_end";
      subtaskId: string;
      status: "success" | "error" | "cancelled";
      result?: string;
      error?: string;
    }
  /** 工具参数增量（边解析边推，用于长 diff / 大 JSON 的流式预览） */
  | { type: "tool_params_delta"; toolCallId: string; delta: string }
  /** 工具执行中（子命令行脉冲 + 实时输出切片） */
  | {
      type: "tool_progress";
      toolCallId: string;
      stdout?: string;
      stderr?: string;
      exitCode?: number;
      linesEmitted?: number;
    }
  /** 成本透明（§10.7）：每会话累计 token 与估算成本（美元）。#58:token 优先真实用量，金额维持估算 */
  | {
      type: "cost_update";
      sessionId: string;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      /** #58:token 口径标注——measured=全部轮次有真实 usage / mixed=部分 / estimated=全部估算 */
      tokensSource?: "measured" | "mixed" | "estimated";
    }
  /** 停滞告警（§10.7）：某步骤超阈值无进展时提示「疑似卡死」 */
  | { type: "stuck_warning"; stepId?: string; stuckSeconds: number; hint: string }
  /** 文件改动（§6.3/§6.10）：文件工具写/改/删后下发，携带 unified diff 供 Inline Diff 逐条 accept/reject */
  | {
      type: "file_changed";
      path: string;
      operation: "create" | "modify" | "delete";
      oldContent: string;
      newContent: string;
      diff: string;
      additions: number;
      deletions: number;
    }
  /** 会话级 Agent 循环轨迹（能力 B）：每轮上下文注入/LLM请求/LLM响应/工具调用各一条，按 sessionId 绑定、可回放 */
  | { type: "trace"; entry: TraceEntry }
  /** #24 用户中途实时补充（运行中指定发送）：core 接收后经 pendingInjections 并入下一轮上下文，令 LLM 重新推理；前端据此即时渲染用户气泡 */
  | { type: "injection"; content: string }
  /** #47 批量问卷已解决：把结构化问答落执行流（内联回显，替代末尾卡片） */
  | { type: "ask_resolved"; interruptId: string; items: AskResolvedItem[] }
  /** #57 超时/断线自动拒绝广播：core 内部超时兜底后同步通知前端关闭中断卡，避免卡片永驻、点击无效 */
  | { type: "interrupt_closed"; interruptId: string; message?: string; auto?: boolean }
  /** 子代理状态（功能 D）：主代理委派子任务后下发给前端的进度卡片，不阻断主对话流（复用 HITL 挂起-唤醒同源机制） */
  | {
      type: "subagent_status";
      taskId: string;
      status: "pending" | "running" | "done" | "failed";
      label: string;
      stepId?: string;
      planId?: string;
      /** 子代理返回的结构化结果摘要（压缩后） */
      result?: string;
    };
