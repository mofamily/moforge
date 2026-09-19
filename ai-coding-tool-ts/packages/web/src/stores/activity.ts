import { defineStore } from "pinia";
import { ref } from "vue";
import { loadActivity, saveActivity, loadRoundSummaries } from "../composables/traceStore";

/**
 * 对话区「Agent 执行流」数据源（取代任务卡方案）。
 *
 * 与旧「折叠摘要列表」的核心差别：这里保存的是**有序执行段序列**——
 * agent 的每一段文字 / 每一次工具调用 / 每次文件改动，都按事件真实发生顺序
 * 落到同一条 assistant 消息的段序列里，因此能在对话区**按发生顺序交错渲染**
 * （思考段 → 工具行 → 思考段 → 工具行 …），而不是把工具调用堆到对话末尾。
 *
 * 与右栏 TracePanel（详细层：参数/结果/token/耗时）分层：本 store 只承载
 * 「本轮执行过程」的可读时间线。
 *
 * 按 assistant 消息 id 归类，故同一会话里多轮对话各自的执行流互不干扰；
 * 切换会话时由调用方 reset() 清空（消息 id 全局唯一，残留不会串台）。
 */

/** 执行段状态：运行中 / 完成 / 失败 / 待授权 / 已拒绝（用户拒绝执行工具） */
export type SegStatus = "running" | "done" | "error" | "awaiting" | "rejected";

/** 文本段：agent 输出的正文/叙述（流式累积，遇工具调用即封口） */
export interface SegText {
  kind: "text";
  text: string;
  /** 仍在流式输出中（用于展示光标/占位） */
  streaming?: boolean;
}

/** 思考段：真实 LLM 推理流（reasoning_content） */
export interface SegThinking {
  kind: "thinking";
  text: string;
}

/** 元信息段：检索上下文 / 已规划 / 步骤状态等轻量行 */
export interface SegMeta {
  kind: "meta";
  /** 稳定 id（同一语义复用时覆盖，如 context / planning / step:<id>） */
  id: string;
  tag: "context" | "plan" | "step";
  label: string;
  target?: string;
  status?: SegStatus;
}

/** 工具段：一次工具调用（人话动作 + 目标 + 状态 + 可展开的入参/结果） */
export interface SegTool {
  kind: "tool";
  id: string;
  /** 原始工具名（bash / read_file …），用于右上角小标 */
  toolName: string;
  /** 人话动作（读取文件 / 运行命令 / 写入文件 …） */
  label: string;
  /** 操作目标（文件路径 / 命令 / 查询词，已截断） */
  target: string;
  status: SegStatus;
  /** 入参 JSON 文本 */
  input?: string;
  /** 成功输出 */
  output?: string;
  /** 失败原因 */
  error?: string;
  /** 本段开始时刻（epoch ms，仅运行中的工具段记录）：供「运行中 · 12s」耗时展示 */
  startedAt?: number;
}

/** 文件改动段：可展开 Inline Diff */
export interface SegFile {
  kind: "file";
  path: string;
  operation: string;
  additions?: number;
  deletions?: number;
  diff?: string;
  oldContent?: string;
  newContent?: string;
}

export type ExecSeg = SegText | SegThinking | SegMeta | SegTool | SegFile;

export const useActivityStore = defineStore("activity", () => {
  /**
   * 执行流：assistant 消息 id → 有序执行段序列。
   * 刷新不丢「Agent 执行过程」：历史执行流由服务端落库（agent_activity 表，~/.mofang/sessions.db，
   * 隐私本地），首屏通过 load(sessionId) 从后端回放；轮次终态收敛时 finalizeStream 调 saveActivity 落库。
   * 不再使用 localStorage（不符合桌面包隐私本地化目标，且清缓存即丢）。
   */
  const streams = ref<Record<string, ExecSeg[]>>({});

  /** 取某消息的执行段序列（只读，可能为空数组） */
  function get(messageId: string): ExecSeg[] {
    return streams.value[messageId] || [];
  }

  /** 取某消息的执行段数组引用（不存在则创建），供内部追加/更新 */
  function ensure(messageId: string): ExecSeg[] {
    if (!streams.value[messageId]) streams.value[messageId] = [];
    return streams.value[messageId];
  }

  /** 清空单个消息的执行流（重发同一会话某轮时用） */
  function clearStream(messageId: string) {
    streams.value[messageId] = [];
  }

  /** 清空全部执行流（切换会话时用，避免残留串台）。服务端落库由 load/save 管理，不碰本地存储。 */
  function reset() {
    streams.value = {};
  }

  /**
   * 追加一段正文文本：尾部若已是文本段则并入（流式累积），
   * 否则新建文本段——这样「工具调用之后的文本」自然成为新段，实现交错。
   */
  function appendText(messageId: string, chunk: string) {
    if (!chunk) return;
    const list = ensure(messageId);
    const last = list[list.length - 1];
    if (last && last.kind === "text") {
      last.text += chunk;
      last.streaming = true;
    } else {
      list.push({ kind: "text", text: chunk, streaming: true });
    }
  }

  /** 追加思考流：尾部若已是思考段则并入，否则新建 */
  function appendThinking(messageId: string, chunk: string) {
    if (!chunk) return;
    closeText(messageId);
    const list = ensure(messageId);
    const last = list[list.length - 1];
    if (last && last.kind === "thinking") {
      last.text += chunk;
    } else {
      list.push({ kind: "thinking", text: chunk });
    }
  }

  /** 封口：把尾部文本段标记为「不再流式」（遇到工具/结束事件时调用） */
  function closeText(messageId: string) {
    const list = get(messageId);
    for (let i = list.length - 1; i >= 0; i--) {
      const seg = list[i];
      if (seg.kind === "text") {
        seg.streaming = false;
        break;
      }
      // 允许跨过思考段继续往前找文本段；遇到工具/文件段则停止
      if (seg.kind !== "thinking") break;
    }
  }

  /** 插入或更新一个工具段（同 id 覆盖，兼容「授权二次触发 tool_start」） */
  function pushTool(messageId: string, seg: SegTool) {
    closeText(messageId);
    // 运行中的工具段记录起始时刻（仅首次），供对话区展示「运行中 · 12s」耗时（对标 Qoder）
    if (seg.status === "running" && !seg.startedAt) seg.startedAt = Date.now();
    const list = ensure(messageId);
    const idx = list.findIndex((s) => s.kind === "tool" && s.id === seg.id);
    if (idx >= 0) list[idx] = seg;
    else list.push(seg);
  }

  /** 按 id 局部更新工具段（置终态 + 写入输出/错误） */
  function updateTool(messageId: string, id: string, patch: Partial<SegTool>) {
    if (!id) return;
    const target = get(messageId).find(
      (s): s is SegTool => s.kind === "tool" && s.id === id,
    );
    if (target) Object.assign(target, patch);
  }

  /** 按稳定 id 写入/更新元信息段（context / planning / step:<id>） */
  function upsertMeta(messageId: string, seg: SegMeta) {
    const list = ensure(messageId);
    const idx = list.findIndex((s) => s.kind === "meta" && s.id === seg.id);
    if (idx >= 0) {
      list[idx] = seg;
    } else {
      // 规划占位/上下文类元信息尽量靠前；其余按发生顺序追加
      list.push(seg);
    }
  }

  /** 追加文件改动段（封口尾部文本后插入，保证顺序） */
  function pushFile(messageId: string, seg: SegFile) {
    closeText(messageId);
    ensure(messageId).push(seg);
  }

  /**
   * 终态收敛（Issue B）：把一条执行流里所有「还在运行」的段收口，消除「正在思考」残留。
   * - 文本段：封口（不再流式）；
   * - 工具段：running/awaiting → done（出错时 error）；
   * - 元信息段：running → done/error；
   * - 特别地，纯「规划占位」(`planning` 且仍无 target，未被 `task_plan` 升级为「已规划 N 步」)
   *   在成功终态时直接移除，避免「已完成还在思考」的观感。
   */
  function finalizeStream(
    messageId: string,
    outcome: "done" | "error" = "done",
    sessionId?: string,
  ) {
    const list = get(messageId);
    if (!list.length) return;
    for (const seg of list) {
      if (seg.kind === "text") {
        seg.streaming = false;
      } else if (seg.kind === "tool") {
        // 已拒绝的段保持 rejected（不在终态收敛时被误改成 done），让对话区明确展示「用户拒绝」
        // rejected 段已因不满足 running/awaiting 而被本条件排除，不会被误收敛为 done
        if (seg.status === "running" || seg.status === "awaiting") {
          seg.status = outcome === "error" ? "error" : "done";
        }
      } else if (seg.kind === "meta") {
        if (seg.status === "running") {
          seg.status = outcome === "error" ? "error" : "done";
        }
      }
    }
    // 移除纯规划占位（planning 且仍无 target）：成功终态时直接消失
    const final = list.filter(
      (s) => !(s.kind === "meta" && s.id === "planning" && outcome === "done" && !s.target),
    );
    streams.value[messageId] = final;
    // 能力 B-2：轮次终态收敛即落库（替代原 localStorage 方案）。
    // 刷新后由 load(sessionId) 从服务端回放，彻底解决「刷新丢执行过程」且符合桌面包隐私本地化目标。
    if (sessionId) {
      void saveActivity(sessionId, messageId, final);
    }
  }

  /**
   * 首屏/切会话：从服务端回放该会话的历史执行流（刷新不丢「Agent 执行过程」）。
   * 整体替换内存缓冲（切会话时无在途轮次，安全）；实时 WS 事件仍会向 streams 追加新轮次。
   *
   * @param sessionId 会话 ID
   */
  async function load(sessionId: string): Promise<void> {
    if (!sessionId) {
      streams.value = {};
      return;
    }
    const remote = await loadActivity(sessionId);
    const next: Record<string, ExecSeg[]> = {};
    for (const [messageId, segs] of Object.entries(remote)) {
      if (Array.isArray(segs)) next[messageId] = segs as ExecSeg[];
    }
    streams.value = next;

    // 能力 B-2 补（#25）：回放历史「本轮对话总结」，写入逐轮容器避免刷新丢失。
    // 与执行流同源 SQLite（round_summaries 表），taskStore 持久化通道一致。
    try {
      const summaries = await loadRoundSummaries(sessionId);
      const { useTaskStore } = await import("./task");
      const task = useTaskStore();
      for (const [messageId, summary] of Object.entries(summaries)) {
        if (summary && typeof summary === "object") {
          task.setRoundSummary(messageId, summary as never);
        }
      }
    } catch {
      /* 回放总结失败不致命 */
    }
  }

  return {
    streams,
    get,
    ensure,
    clearStream,
    reset,
    load,
    appendText,
    appendThinking,
    closeText,
    pushTool,
    updateTool,
    upsertMeta,
    pushFile,
    finalizeStream,
  };
});
