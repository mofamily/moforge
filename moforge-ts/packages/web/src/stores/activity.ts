/**
 * Activity。
 *
 * 导出符号：useActivityStore。
 */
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
import type { SegStatus, SegText, SegThinking, SegMeta, SegTool, SegFile, SegAsk, AskQView, AskAView, ExecSeg } from "./activity-types";
export type { SegStatus, SegText, SegThinking, SegMeta, SegTool, SegFile, SegAsk, AskQView, AskAView, ExecSeg } from "./activity-types";

/** 执行段状态：运行中 / 完成 / 失败 / 待授权 / 已拒绝（用户拒绝执行工具） */

/** 文本段：agent 输出的正文/叙述（流式累积，遇工具调用即封口） */

/** 思考段：真实 LLM 推理流（reasoning_content） */

/** 元信息段：检索上下文 / 已规划 / 步骤状态等轻量行 */

/** 工具段：一次工具调用（人话动作 + 目标 + 状态 + 可展开的入参/结果） */

/** 文件改动段：可展开 Inline Diff */

/** 提问段（#47）：Agent 向用户提问 + 用户回答的内联回显（执行流一等公民，替代末尾卡片） */
/** 提问段中的单题视图 */
/** 提问段中的单题回答视图 */


export const useActivityStore = defineStore("activity", () => {
  /**
   * 执行流：assistant 消息 id → 有序执行段序列。
   * 刷新不丢「Agent 执行过程」：历史执行流由服务端落库（agent_activity 表，~/.moforge/sessions.db，
   * 隐私本地），首屏通过 load(sessionId) 从后端回放；轮次终态收敛时 finalizeStream 调 saveActivity 落库。
   * 不再使用 localStorage（不符合桌面包隐私本地化目标，且清缓存即丢）。
   */
  const streams = ref<Record<string, ExecSeg[]>>({});

  /**
   * #226：本轮终态信号（assistant 消息 id → done/error）。
   * finalizeStream 是所有终态（done/error/cancel/pause/断连收敛）的统一入口，在此整体替换引用，
   * 供 ChatPanelV3 可靠触发「过程区自动收起」。错误终态无总结卡，旧的 roundSummaries watch 不触发；
   * 且 messages/streams 的原地 mutation 不换引用、非 deep watch 捕捉不到（已实测增量=0）。
   */
  const terminalOutcome = ref<Record<string, "done" | "error">>({});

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
    // #226：重发/复用 id 时清除终态标记，避免新一轮被上一轮终态信号误收起
    if (messageId in terminalOutcome.value) {
      const next = { ...terminalOutcome.value };
      delete next[messageId];
      terminalOutcome.value = next;
    }
  }

  /** 清空全部执行流（切换会话时用，避免残留串台）。服务端落库由 load/save 管理，不碰本地存储。 */
  function reset() {
    streams.value = {};
    terminalOutcome.value = {};
  }

  /**
   * 追加一段正文文本：尾部若已是文本段则并入（流式累积），
   * 否则新建文本段——「工具调用之后的文本」因此成为新段，实现交错。
   *
   * #185：新段默认 channel=answer（候选正文）。一旦其后出现工具/文件/思考/提问等过程事件，
   * 由 `demoteText` 把这段翻成 process 移入执行过程区；本轮最后一个文本段保持 answer。
   */
  function appendText(messageId: string, chunk: string, final = false) {
    if (!chunk) return;
    // #20 修复：final 文本（一次性完整文本）到达前，先封口前一个仍在流式的文本段，
    // 否则旧 streaming 段的光标会残留在新段之前，造成「光标不收口」。
    if (final) closeText(messageId);
    const list = ensure(messageId);
    const last = list[list.length - 1];
    const wantStreaming = !final;
    // 一次性完整文本（final）不入流式通道：与尾部流式段不合并，直接落为非流式段（不渲染光标）
    if (last && last.kind === "text" && last.streaming === wantStreaming) {
      last.text += chunk;
    } else {
      list.push({ kind: "text", text: chunk, streaming: wantStreaming, channel: "answer" });
    }
  }

  /** 追加思考流：尾部若已是思考段则并入，否则新建 */
  function appendThinking(messageId: string, chunk: string) {
    if (!chunk) return;
    demoteText(messageId);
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

  /**
   * #185：封口并降级为过程旁白。
   *
   * 此前 `pushTool` 直接 `closeText` —— 正文被工具事件切成多块，跨块的表格/列表摊成两段
   * （用户反馈「带表格的长报告被切成两段」）。现在改为：文本段本身不拆，只把「其后还有过程事件」
   * 这件事记进 channel，渲染层据此把它移入执行过程区；真正交付给用户的结论段保持 answer。
   */
  function demoteText(messageId: string) {
    const list = get(messageId);
    for (let i = list.length - 1; i >= 0; i--) {
      const seg = list[i];
      if (seg.kind === "text") {
        seg.streaming = false;
        seg.channel = "process";
        break;
      }
      if (seg.kind !== "thinking") break;
    }
  }

  /** 插入或更新一个工具段（同 id 覆盖，兼容「授权二次触发 tool_start」） */
  function pushTool(messageId: string, seg: SegTool) {
    demoteText(messageId);
    // 运行中的工具段记录起始时刻（仅首次），供对话区展示「运行中 · 12s」耗时（对标 Qoder）
    if (seg.status === "running" && !seg.startedAt) seg.startedAt = Date.now();
    const list = ensure(messageId);
    const idx = list.findIndex((s) => s.kind === "tool" && s.id === seg.id);
    // #273（三轮审查 P2）：同 id 覆盖必须保留段对象引用——AgentActivity 的 WeakMap 稳定 key
    // 绑在对象引用上，直接 list[idx]=seg 会让 key 漂移、工具组 gid 变化、折叠态丢失。
    if (idx >= 0) Object.assign(list[idx], seg);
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
    // #188 回归修复：元信息**不**触发正文降级。
    // progress / heartbeat 也走这里（前端每 N 秒一次），若在此 demoteText，
    // 正文会被心跳反复打断、丢进已折叠的过程区 —— 只有工具/文件/提问/思考才是真正的「过程事件」。
    const list = ensure(messageId);
    const idx = list.findIndex((s) => s.kind === "meta" && s.id === seg.id);
    if (idx >= 0) {
      // 审查 P1：整段替换会丢掉原段上的 seq，导致 restoreOrder 守卫整体失败。
      // 保留 seq 与原对象引用（WeakMap key 稳定），只覆盖业务字段。
      const old = list[idx] as any;
      const incoming = seg as any;
      if (typeof old.seq === "number" && typeof incoming.seq !== "number") incoming.seq = old.seq;
      Object.assign(old, incoming);
    } else {
      // 规划占位/上下文类元信息尽量靠前；其余按发生顺序追加
      list.push(seg);
    }
  }

  /** #1209-4：按服务端事件序号恢复因果顺序；旧历史段无 seq 时保持原顺序。 */
  function restoreOrder(messageId: string) {
    const list = streams.value[messageId];
    if (!list || list.length < 2) return;
    if (!list.every((s) => typeof (s as any).seq === "number")) return;
    list.sort((a, b) => ((a as any).seq as number) - ((b as any).seq as number));
  }

  /** 追加文件改动段（封口尾部文本后插入，保证顺序） */
  function pushFile(messageId: string, seg: SegFile) {
    demoteText(messageId);
    ensure(messageId).push(seg);
  }

  /** #47：本轮执行流内落「向用户提问」段（status=asked），回答后由 updateAsk 原地展开 */
  function pushAsk(messageId: string, seg: SegAsk) {
    demoteText(messageId);
    const list = ensure(messageId);
    const idx = list.findIndex((s) => s.kind === "ask" && s.id === seg.id);
    // #273（三轮审查 P2）：同 id 覆盖必须保留段对象引用——AgentActivity 的 WeakMap 稳定 key
    // 绑在对象引用上，直接 list[idx]=seg 会让 key 漂移、工具组 gid 变化、折叠态丢失。
    if (idx >= 0) Object.assign(list[idx], seg);
    else list.push(seg);
  }

  /** #47：把批量回答写回对应的「向用户提问」段（status=answered + answers） */
  function updateAsk(messageId: string, id: string, patch: Partial<SegAsk>) {
    if (!id) return;
    const target = get(messageId).find(
      (s): s is SegAsk => s.kind === "ask" && s.id === id,
    );
    if (target) Object.assign(target, patch);
  }

  /**
   * 终态收敛（Issue B）：把一条执行流里所有「还在运行」的段收口，消除「正在思考」残留。
   * - 文本段：封口（不再流式）；
   * - 工具段：running/awaiting → done（出错时 error）；
   * - 元信息段：running → done/error；
   * - 特别地，纯「规划占位」(`planning` 且仍无 target，未被 `task_plan` 升级为「已规划 N 步」)
   *   在成功/失败终态时都直接移除，避免「已完成/出错却还挂着『任务解析中』」的观感（#97）。
   */
  function finalizeStream(
    messageId: string,
    outcome: "done" | "error" = "done",
    sessionId?: string,
  ) {
    const list = get(messageId);
    // #226：记录本轮终态（整体替换引用 → 触发 ChatPanelV3 收起 watch），空流分支同样适用
    terminalOutcome.value = { ...terminalOutcome.value, [messageId]: outcome };
    // #40：空执行流也必须走完落库。纯文本问答轮（无工具/思考段）本就可能没有段，
    // 早期 `if (!list.length) return;` 会让这类轮次永远不落库 → 刷新后该轮无执行流，
    // 前端回退到 MessageBubbleV2 且（若 streaming 残留）卡在「正在生成…」。
    // 这里改为：空流同样写一条空数组落库（语义 = 该轮已终结、无执行段），使终态可回放。
    if (!list.length) {
      streams.value[messageId] = [];
      if (sessionId) {
        void saveActivity(sessionId, messageId, [], { terminal: true }).then((ok) => {
          if (!ok) console.warn(`[activity] 空流终态落库失败 message=${messageId}`);
        });
      }
      return;
    }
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
          // #1209-3：仅改状态色不够——标签/副标题还停在「分析需求中 · 正在分析需求…」，
          // 运行结束后读起来仍是「进行中」。终态时一并改成已完成的文案。
          if (seg.id === "planning") {
            seg.label = outcome === "error" ? "分析中断" : "分析完成";
            seg.target = outcome === "error" ? "本轮已结束" : "本轮未生成步骤计划";
          }
        }
      }
    }
    // 移除纯规划占位（planning 且仍无 target）：成功或失败终态都直接消失，
    // 避免出错/死亡运行轮次仍残留一条「任务解析中」步骤（#97）。
    const final = list.filter(
      (s) => !(s.kind === "meta" && s.id === "planning" && !s.target),
    );
    streams.value[messageId] = final;
    // 能力 B-2：轮次终态收敛即落库（替代原 localStorage 方案）。
    // 刷新后由 load(sessionId) 从服务端回放，彻底解决「刷新丢执行过程」且符合桌面包隐私本地化目标。
    if (sessionId) {
      void saveActivity(sessionId, messageId, final, { terminal: true }).then((ok) => {
        if (!ok) console.warn(`[activity] 终态落库失败 message=${messageId}`);
      });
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
      terminalOutcome.value = {};
      return;
    }
    const remote = await loadActivity(sessionId);
    const next: Record<string, ExecSeg[]> = {};
    for (const [messageId, segs] of Object.entries(remote)) {
      if (Array.isArray(segs)) next[messageId] = segs as ExecSeg[];
    }
    streams.value = next;
    // #226：历史轮次的收起由 ChatPanelV3 第二处 watch（streams 引用替换触发）负责，终态信号仅用于实时轮
    terminalOutcome.value = {};

    // 能力 B-2 补（#25）：回放历史「本轮对话总结」，写入逐轮容器避免刷新丢失。
    // 与执行流同源 SQLite（round_summaries 表），taskStore 持久化通道一致。
    try {
      const summaries = await loadRoundSummaries(sessionId);
      const { useTaskStore } = await import("./task");
      const task = useTaskStore();
      for (const [messageId, summary] of Object.entries(summaries)) {
        if (summary && typeof summary === "object") {
          const s = summary as any;
          // #90：刷新回放的「本轮总结」若残留 pending（DB 曾落过「生成中」骨架占位），
          // 其 LLM 早已不会续填，必须剥离 pending，否则 TaskSummaryCard 永久渲染「生成中」骨架。
          // 纯骨架（无 overview/sections 实质内容）→ 直接丢弃，避免对话区永驻「正在汇总本轮结果…」。
          if (s.pending === true) {
            const hasContent =
              (typeof s.overview === "string" && s.overview.trim().length > 0) ||
              (Array.isArray(s.sections) && s.sections.length > 0);
            if (!hasContent) continue;
            delete s.pending;
          }
          // #94：若回放的总结 stats 为空（LLM 超时落库的空兜底），用本轮回放的执行流段真实重算工具次数，
          // 避免刷新后「本轮执行」卡片恒显 0 次（用户反馈）。仅修正计数，不动 overview/sections。
          if (s.stats && s.stats.total === 0) {
            const segs = streams.value[messageId] || [];
            const toolSegs = segs.filter((x: any) => x.kind === "tool");
            if (toolSegs.length > 0) {
              const failedSegs = toolSegs.filter((x: any) => x.status === "error" || x.status === "rejected");
              s.stats = {
                total: toolSegs.length,
                done: toolSegs.length - failedSegs.length,
                failed: failedSegs.length,
                skipped: 0,
              };
            }
          }
          task.setRoundSummary(messageId, s as never);
        }
      }
    } catch {
      /* 回放总结失败不致命 */
    }
  }

  return {
    streams,
    terminalOutcome,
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
    restoreOrder,
    pushFile,
    pushAsk,
    updateAsk,
    finalizeStream,
  };
});

