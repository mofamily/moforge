/**
 * useAgent - Web 版 Agent 通信钩子
 *
 * 通过 HTTP POST /api/chat/send 发起 Agent 请求，
 * 通过 WebSocket /ws/chat 接收实时事件流。
 */
import { ref, readonly, watch } from "vue";
import { ElMessage } from "element-plus";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useSessionStore } from "../stores/session";
import { useProjectStore } from "../stores/project";
import { useTaskStore } from "../stores/task";
import { useTimelineStore } from "../stores/timeline";
import { useActivityStore } from "../stores/activity";
import { useMessageQueueStore } from "../stores/messageQueue";
import type { SegStatus, SegText, SegTool, SegFile } from "../stores/activity";
import { createChatWS } from "../api/chat";
import { getAuthHeaders } from "../api/auth";
import type { WSMessage, ChatInputImage, VisionContent, InterruptResponse, TimelineStepItem, TrustGrant } from "../types";
import type { ProjectFile } from "../types/project";
import type { ToolResult, TaskSummary } from "@ai-tool/core";
import { pushServerLog } from "../composables/logStore";
import { pushTrace, saveRoundSummary } from "../composables/traceStore";

// 模块级共享状态 — 确保所有 useAgent 实例访问同一个 WS 连接和计时器
let currentWS: ReturnType<typeof createChatWS> | null = null;
let elapsedTimer: ReturnType<typeof setInterval> | null = null;
/** 是否就绪（可作为初始态展示） */
const sharedIsReady = ref(true);
/** 是否有 Agent 任务正在运行 */
const sharedIsRunning = ref(false);
/** #24 用户手动停止后，抑制队列自动排空（避免「点了停止又自动发下一条」的违和） */
const sharedManualStop = ref(false);
/** 任务已运行时长（秒），由计时器累加 */
const sharedElapsed = ref(0);
/** 当前正在执行的工具名称（用于状态栏展示） */
const sharedActiveToolName = ref("");
/** 当前工具状态（running / awaiting_approval 等） */
const sharedActiveToolStatus = ref("");
/** 全局错误信息（展示给用户并转为人话提示） */
const sharedError = ref<string | null>(null);
/** 上下文用量统计（P2-7）：由 context_hint/context_usage 事件累积更新 */
const sharedContextUsage = ref<{
  /** 历史对话占用的 token */
  historyTokens: number;
  /** 本次检索召回注入的 token */
  retrievedTokens: number;
  /** 系统提示等固定上下文 token */
  contextTokens: number;
  /** 合计（≈ 单轮 prompt token） */
  totalTokens: number;
  /** 召回的历史轮次数量 */
  retrievedTurns: number;
  /** 召回涉及的话题 */
  topics: string[];
}>({
  historyTokens: 0,
  retrievedTokens: 0,
  contextTokens: 0,
  totalTokens: 0,
  retrievedTurns: 0,
  topics: [],
});
/** 是否正在自动重连（#113） */
const sharedReconnecting = ref(false);
/** 当前重连尝试次数（#113，用于提示条展示） */
const sharedReconnectAttempt = ref(0);
/** 问题1/§4.1：规划阶段进度状态（progress/heartbeat 事件），供空 streaming 占位显示「仍在思考」 */
const sharedPlanningStatus = ref("");
/** 最近一次用户消息内容（V3 重新生成功能使用） */
const sharedLastUserMessage = ref("");
/** 本会话「记住的授权」列表（§4.8.2 信任管理面板） */
const sharedTrustGrants = ref<TrustGrant[]>([]);

/**
 * 给 Promise 加超时，避免当后端不可达 / WS 握手卡住时调用方永久挂起。
 * 超时后 reject，由上层 catch 统一复位 isRunning 等运行态，杜绝死锁。
 */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms),
    ),
  ]);
}

/**
 * 把任意字符串压成单行并截断，便于在操作流里展示文件/命令/结果摘要。
 */
/** 去掉后端进度占位里的 emoji/前缀，作为「任务拆解中」的副文本明细 */
function cleanPlanHint(msg?: string): string {
  return (msg || "").replace(/^[\u23f3\s]+/, "").trim();
}

function truncate(s: string, n: number): string {
  if (!s) return "";
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

/**
 * 由工具名 + 参数推断「执行流」里展示的人话动作与目标。
 * 让对话区一眼能看懂 agent 刚才做了什么（读哪个文件、跑哪条命令），而非一堆原始工具名。
 */
function describeTool(name: string, params: any): { label: string; target: string } {
  const p = params || {};
  const path = p.path || p.file_path || p.filePath || p.target || "";
  const cmd = typeof p.command === "string" ? p.command : "";
  const query = p.query || p.pattern || p.regex || "";
  switch (name) {
    case "read_file": return { label: "读取文件", target: path };
    case "write_file": return { label: "写入文件", target: path };
    case "edit_file":
    case "patch_file":
    case "apply_patch": return { label: "编辑文件", target: path };
    case "bash":
    case "run_command":
    case "exec":
    case "shell":
    case "terminal":
    case "background_terminal": return { label: "终端命令", target: cmd || name };
    case "search":
    case "grep":
    case "search_files":
    case "ripgrep": return { label: "搜索内容", target: query || path };
    case "list_files":
    case "list_dir":
    case "list_directory": return { label: "列出目录", target: path };
    case "glob":
    case "find_files": return { label: "查找文件", target: query || path };
    default: return { label: "调用工具", target: name + (path ? " · " + path : "") };
  }
}

/** 安全地把任意对象序列化为可读 JSON 文本（失败则回退 String） */
function safeJsonText(v: unknown): string | undefined {
  if (v == null) return undefined;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** 已出现过 SUMMARY 标记的消息集合：标记之后的文本属「本轮总结」，不再进执行流（避免与总结卡重复） */
const summaryStarted = new Set<string>();

/**
 * 合成「简单模式」本轮结果汇总（设计文档 Issue C）。
 * 简单模式 core 仅 `yield { type: "done" }`，无 `task_done` / `summary`，故前端根据执行流 + 助手最终回答
 * 合成一张结构化 `TaskSummary`，写入逐轮容器（按助手消息 id），使对话区该轮末尾出现独立汇总卡。
 */
function buildSimpleSummary(assistantId: string): TaskSummary {
  const act = useActivityStore();
  const segs = act.get(assistantId);
  const tools = segs.filter((s): s is SegTool => s.kind === "tool");
  const failed = tools.filter((s) => s.status === "error").length;
  const fileSegs = segs.filter((s): s is SegFile => s.kind === "file");
  // #26 原意：总结不能与执行流正文「逐字」重复（同一屏出现两遍）。
  // 用户反馈（2026-09-19）：但总结**必须回答用户问题**，不能只剩「调用工具 N 次」这类过程统计。
  // 折中：overview 主体取助手本轮最终答复正文（text 段＝真正的「答案」），
  // 过程统计降级为末尾一行「— 调用工具 N 次…。」补充；正文缺失时才回退到纯过程描述。
  // 这样既回答了问题，又与 process 区（工具/思考明细）区分，不构成同一份流水账的重复。
  const textSegs = segs.filter((s): s is SegText => s.kind === "text");
  const answer = textSegs
    .map((s) => (s.text || "").trim())
    .filter(Boolean)
    .join("\n\n")
    .trim();
  const procLine =
    tools.length > 0 || fileSegs.length > 0
      ? [
          tools.length > 0
            ? `调用工具 ${tools.length} 次${failed > 0 ? `，其中 ${failed} 次失败` : "，全部成功"}`
            : "",
          fileSegs.length > 0 ? `改动文件 ${fileSegs.length} 个` : "",
        ]
          .filter(Boolean)
          .join("，")
      : "未调用工具、未改动文件";
  let overview: string;
  if (answer) {
    // 先答案，后过程：让用户先看到结论，再看到执行代价
    overview = `${answer}\n\n— ${procLine}。`;
  } else if (tools.length > 0 || fileSegs.length > 0) {
    overview = `本轮${procLine}。`;
  } else {
    overview = "本轮为纯问答，模型直接作答，未调用工具、未改动文件。";
  }
  const sections: TaskSummary["sections"] = [];
  if (fileSegs.length > 0) {
    sections.push({
      severity: "ok",
      title: `文件改动 ${fileSegs.length} 个`,
      detail: fileSegs.map((f) => f.path).join("、"),
    });
  }
  if (failed > 0) {
    sections.push({
      severity: "critical",
      title: `${failed} 个工具调用失败`,
      detail: tools
        .filter((s) => s.status === "error")
        .map((s) => s.label + (s.target ? " · " + s.target : ""))
        .join("、"),
    });
  }
  const safeOverview = overview.length > 2000 ? overview.slice(0, 2000) + "…（已省略后续）" : overview;
  // #31：结果报告需含「待你决策」——本地兜底仅在工具失败时给出可操作项
  const decisions: string[] = [];
  if (failed > 0) decisions.push(`有 ${failed} 个工具调用失败，请确认是否重试或调整方案。`);
  return {
    overview: safeOverview,
    stats: { total: tools.length, done: tools.length - failed, failed, skipped: 0 },
    sections,
    decisions: decisions.length ? decisions : undefined,
    outcome: "done",
  };
}

/**
 * 把 WS 事件流按「真实发生顺序」落成对话区执行段（ExecSeg）——取代任务卡方案的核心。
 * 设计为在 sendMessage / resumeWS 两个 onEvent 回调顶部统一调用，避免重复分支。
 *
 * 关键不变量：同一条 assistant 消息内，段序列的顺序 == 事件发生顺序，
 * 因此渲染时文本段与工具段天然交错（思考→工具→思考→工具…），
 * 而不是像旧实现那样把本轮所有工具调用堆到对话末尾。
 *
 * @param msg 单条 WS 事件
 * @param messageId 本轮 assistant 消息 id（执行流按此归类）
 */
function recordSegments(msg: WSMessage, messageId: string) {
  const act = useActivityStore();
  switch (msg.type) {
    case "injection":
      // #24 运行中实时补充：把「用户中途补充的内容」作为一条元信息段落进执行流，
      // 让对话区可见「这次运行中补了什么」（此前该事件被前端忽略，补充只存在于用户自己的气泡里）。
      act.upsertMeta(messageId, {
        kind: "meta",
        id: `inject-${Date.now()}`,
        tag: "context",
        label: "用户中途补充",
        target: (msg.content || "").slice(0, 60),
        status: "done",
      });
      break;
    case "context_hint":
      // 上下文注入：固定 id "context" 复用同一行
      if (msg.hint) {
        const turns = msg.hint.turnCount || 0;
        const topics = (msg.hint.topics || []).join("、");
        act.upsertMeta(messageId, {
          kind: "meta", id: "context", tag: "context", label: "检索上下文",
          target: `召回 ${turns} 轮${topics ? " · 话题 " + topics : ""}`, status: "done",
        });
      }
      break;
    case "task_plan":
      // 计划到达：把运行中的「任务拆解中」标记完成（含步数）
      if (msg.steps && msg.steps.length) {
        act.upsertMeta(messageId, {
          kind: "meta", id: "planning", tag: "plan", label: "已拆解",
          target: `共 ${msg.steps.length} 步`, status: "done",
        });
      }
      break;
    case "progress":
    case "heartbeat":
      // 任务拆解占位：固定 id "planning" 持续刷新。
      // 统一标签为「任务拆解中」（用户要求独立状态），后端明细（分析需求/规划步骤）降为 target 副文本。
      act.upsertMeta(messageId, {
        kind: "meta", id: "planning", tag: "plan",
        label: "任务拆解中",
        target: cleanPlanHint(msg.message),
        status: "running",
      });
      break;
    case "thinking":
      // 仅 chat 期推理流进对话区执行流（plan/step 期推理归右栏）
      if (msg.phase === "chat" && msg.content) act.appendThinking(messageId, msg.content);
      break;
    case "text": {
      const raw = msg.content || "";
      if (!raw || isRetryNoise(raw)) break;
      const SUMMARY_MARK = "\u2063SUMMARY\u2063";
      const idx = raw.indexOf(SUMMARY_MARK);
      if (idx >= 0) {
        // 本轮总结由 TaskSummaryCard 呈现，执行流只保留标记之前的正文
        summaryStarted.add(messageId);
        const body = raw.slice(0, idx);
        if (body) act.appendText(messageId, body);
      } else if (!summaryStarted.has(messageId)) {
        act.appendText(messageId, raw);
      }
      break;
    }
    case "tool_start": {
      const toolName = msg.toolName || "工具";
      const { label, target } = describeTool(toolName, msg.params);
      // 用 toolCallId 作稳定 id，避免「授权二次触发 tool_start」产生重复段
      act.pushTool(messageId, {
        kind: "tool",
        id: msg.toolCallId || crypto.randomUUID(),
        toolName,
        label,
        target: truncate(target, 120),
        status: msg.requiresApproval ? "awaiting" : "running",
        input: safeJsonText(msg.params),
      });
      break;
    }
    case "tool_end": {
      const result = msg.result as ToolResult | undefined;
      const success = result?.success !== false;
      const out = typeof result?.output === "string"
        ? result.output
        : (typeof result === "string" ? result : (result ? JSON.stringify(result) : ""));
      const err = typeof result?.error === "string" ? result.error : undefined;
      // 用户拒绝：core 下发的拒绝结果 success=false 且内容含「拒绝」（如 "用户拒绝执行"）
      const isReject = !success && /拒绝/.test(err || out || "");
      if (msg.toolCallId) {
        // 正常结束：按 toolCallId 精确更新对应工具段
        act.updateTool(messageId, msg.toolCallId, {
          status: success ? "done" : (isReject ? "rejected" : "error"),
          output: success ? out : undefined,
          error: success ? undefined : (err || out),
        });
      } else if (isReject) {
        // 拒绝时 core 的 tool_end toolCallId 为空，无法精确匹配；
        // 退而求其次：标记本消息流中最后一个「待授权(awaiting)」工具段为 rejected，
        // 使对话区明确展示「用户拒绝执行」，而非被终态收敛误判为「成功」。
        const list = act.get(messageId);
        for (let i = list.length - 1; i >= 0; i--) {
          const s = list[i];
          if (s.kind === "tool" && s.status === "awaiting") {
            s.status = "rejected";
            s.error = err || out || "用户拒绝执行";
            break;
          }
        }
      }
      break;
    }
    case "task_step": {
      if (!msg.stepId) break;
      const status: SegStatus =
        msg.status === "completed" ? "done"
        : msg.status === "failed" ? "error"
        : msg.status === "pending" || msg.status === "skipped" ? "awaiting"
        : "running";
      // 步骤状态行（标题优先用后端下发的 stepDescription）
      act.upsertMeta(messageId, {
        kind: "meta", id: `step:${msg.stepId}`, tag: "step",
        label: msg.stepDescription || "执行步骤",
        target: status === "running" ? "执行中" : status === "done" ? "已完成" : status === "error" ? "失败" : "待执行",
        status,
      });
      // 步骤叙述文本（与既有 appendContent 一致；重试噪声不进对话区）
      if (msg.detail && !isRetryNoise(msg.detail)) {
        act.appendText(messageId, `${msg.detail}\n\n`);
      } else if (msg.status === "failed") {
        const reasonLine = (msg.detail || "未知错误").split("\n")[0].replace(/^步骤失败:\s*/, "");
        act.appendText(messageId, `⚠️ 步骤「${msg.stepDescription || "步骤"}」执行失败：${reasonLine}\n\n`);
      }
      break;
    }
    case "file_changed":
      if (msg.path && msg.diff != null) {
        act.pushFile(messageId, {
          kind: "file", path: msg.path, operation: msg.operation || "modify",
          additions: msg.additions || 0, deletions: msg.deletions || 0,
          diff: msg.diff, oldContent: msg.oldContent || "", newContent: msg.newContent || "",
        });
      }
      break;
    case "task_done":
    case "task_simple":
    case "done":
      act.closeText(messageId);
      break;
    case "error":
    case "task_pause": {
      act.closeText(messageId);
      const m = msg as any;
      const note = m.reason || m.message || (msg.type === "task_pause" ? "任务已暂停" : "运行出错");
      act.upsertMeta(messageId, {
        kind: "meta", id: "planning", tag: "plan",
        label: msg.type === "task_pause" ? "任务已暂停" : "运行出错",
        target: String(note), status: "error",
      });
      break;
    }
    default:
      break;
  }
}

export function useAgent() {
  const isReady = sharedIsReady;
  const isRunning = sharedIsRunning;
  const elapsed = sharedElapsed;
  const activeToolName = sharedActiveToolName;
  const activeToolStatus = sharedActiveToolStatus;
  const error = sharedError;
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const sessionStore = useSessionStore();
  const projectStore = useProjectStore();
  const queueStore = useMessageQueueStore();
  const taskStore = useTaskStore();
  const timelineStore = useTimelineStore();
  const activityStore = useActivityStore();

  /** 启动运行时长计时器（每 100ms 累加 0.1s） */
  function startElapsedTimer() {
    elapsed.value = 0;
    elapsedTimer = setInterval(() => { elapsed.value += 0.1; }, 100);
  }

  /** 停止并释放时长计时器 */
  function stopElapsedTimer() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  /** 将共享状态置为就绪（初始化入口） */
  function initialize() {
    isReady.value = true;
  }

  /**
   * 问题6 修复：运行态结束时统一清除「规划占位」(正在分析需求/正在思考)。
   * 此前仅在 text 事件清除 planningStatus，若规划期就出错/暂停/取消，该状态会残留，
   * 导致「对话都结束了但正在分析需求还在」的观感（用户反馈的 bug）。
   * 所有终态分支（error/task_done/task_pause/task_simple/done/close/cancel/cleanupWS）
   * 都会把 isRunning 置 false，故只需在此 watch 一次性兜底，无需逐个分支改。
   */
  watch(isRunning, (running) => {
    if (!running) {
      sharedPlanningStatus.value = "";
      // #24 回合结束：队列非空则短延迟后自动补发队首（sendMessage 完成后再触发本 watch，递归到空）。
      if (!sharedManualStop.value) {
        const sid = sessionStore.activeSessionId;
        if (sid) {
          queueStore.load(sid);
          if (queueStore.count(sid) > 0) {
            setTimeout(() => drainNext(), 500);
          }
        }
      }
      sharedManualStop.value = false;
    }
  });

  /**
   * 确保存在一个有效会话 id：若无激活会话则新建，并始终用该 session
   * 重新初始化工作空间，保证后端 workspaceMap 收录本 session 及其文件树。
   *
   * @returns 当前会话 id
   */
  async function ensureSessionId(): Promise<string> {
    // 兜底工作目录：取本机真实默认目录（后端 /default-workspace），
    // 替代历史上不存在的 `/workspace` 占位路径，避免文件读取全空。
    const fallbackWs = projectStore.rootPath || (await projectStore.fetchDefaultWorkspace());

    let sessionId = sessionStore.activeSessionId;
    if (!sessionId) {
      const provider = settingsStore.activeProvider;
      const session = await sessionStore.createSession(
        `会话 ${(sessionStore.sessions.length || 0) + 1}`,
        fallbackWs,
        provider?.model || "unknown",
      );
      sessionId = session.id;
    }

    projectStore.setSessionId(sessionId);

    // 始终用新 session 重新关联工作空间，确保后端 workspaceMap 收录本 session
    const wsPath = projectStore.rootPath || fallbackWs;
    try {
      const initRes = await fetch("/api/project/init", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ path: wsPath, workspaceId: sessionId }),
      });
      if (initRes.ok) {
        const data = await initRes.json();
        projectStore.setProject(data.rootPath || wsPath, data.name || "workspace", data.type || "unknown");
        projectStore.setFiles(data.files || []);
      }
    } catch { /* ignore */ }
    projectStore.loadFileTree();

    return sessionId;
  }

  /**
   * 发送一条用户消息并启动 Agent：校验配置后写入消息、建立 WebSocket、
   * 接收实时事件流，待连接就绪再发 HTTP 请求。
   *
   * @param content 文本消息内容
   * @param images 可选的多模态图片输入
   */
  async function sendMessage(content: string, images?: ChatInputImage[]) {
    // #24 运行中守卫：此前静默 return / 弹警告直接阻断输入。改为「入队」——
    // 用户可在 Agent 执行中继续补充信息或批量发消息，当前回合结束按 FIFO 自动补发。
    if (isRunning.value) {
      const sid = sessionStore.activeSessionId;
      if (!sid) {
        ElMessage.warning("请先选择工作目录再发送");
        return;
      }
      queueStore.enqueue(sid, content, images?.map((img) => ({ dataUrl: img.dataUrl })));
      ElMessage.success("已加入发送队列，当前任务完成后将自动发送");
      return;
    }

    // P2 斜杠命令：以 / 开头且不在运行中时，走本地命令处理（不发给 LLM）
    if (content.trim().startsWith("/")) {
      await handleSlashCommand(content.trim());
      return;
    }

    // P2 @文件提及注入：把消息中的 @相对路径 解析为文件内容并追加为代码块。
    // 用户气泡仍展示原始 @引用（literal），只有下发模型的 payload 携带文件正文。
    const outgoing = await resolveMentions(content);

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "请先在设置中配置模型";
      ElMessage.warning("未配置模型提供商，请先在顶栏或设置中选择一个厂商");
      console.warn("[useAgent] sendMessage 被拒绝：settingsStore.activeProvider 为空（模型未配置）");
      return;
    }
    if (!provider.apiKey) {
      error.value = "请先在设置中配置 API Key";
      ElMessage.warning("当前厂商尚未填写 API Key，请在设置中补全后再发送");
      console.warn(`[useAgent] sendMessage 被拒绝：provider "${provider.id}" 缺少 apiKey`);
      return;
    }

    const messageContent: string | VisionContent[] = images && images.length > 0
      ? [
          { type: "text" as const, text: outgoing },
          ...images.map((img): VisionContent => ({
            type: "image_url",
            image_url: { url: img.dataUrl, detail: "auto" },
          })),
        ]
      : outgoing;

    const sessionId = await ensureSessionId();

    // 首次对话时，自动用第一条用户消息的前几个字更新会话名称
    const currentSession = sessionStore.sessions.find((s) => s.id === sessionId);
    if (currentSession && /^会话 \d+$/.test(currentSession.name)) {
      const titleText = content.trim().replace(/\s+/g, " ").slice(0, 20);
      if (titleText) {
        sessionStore.updateSessionName(sessionId, titleText);
      }
    }

    chatStore.addMessage({
      role: "user",
      content,
      images: images?.map((img) => ({ dataUrl: img.dataUrl })),
    });
    sharedLastUserMessage.value = content;
    const userMessage = chatStore.messages[chatStore.messages.length - 1];
    if (userMessage) {
      timelineStore.setSession(sessionId);
      timelineStore.upsertMessage(userMessage);
    }
    chatStore.setStreaming(true);
    isRunning.value = true;
    startElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    // 新一轮对话：清空上一次任务的计划/步骤/思考/总结/中断等临时态，待新事件逐个重建
    taskStore.clear();
    // 方案 B（取代任务卡）：执行流按 assistant 消息 id 归类存储。新一轮会创建全新的
    // assistantId（见下方 addMessage），其执行流天然为空，故不再整体清空；仅在
    // assistant 消息创建后对其做 clearStream 兜底，避免复用 id 时残留旧段。
    error.value = null;
    sharedReconnecting.value = false;
    sharedReconnectAttempt.value = 0;
    // 问题1/§4.1：每次发消息重置规划占位状态
    sharedPlanningStatus.value = "";
    sharedContextUsage.value = {
      historyTokens: 0,
      retrievedTokens: 0,
      contextTokens: 0,
      totalTokens: 0,
      retrievedTurns: 0,
      topics: [],
    };

    const assistantId = chatStore.addMessage({
      role: "assistant",
      content: "",
      streaming: true,
    });
    const assistantMessage = chatStore.messages.find((message) => message.id === assistantId);
    if (assistantMessage) {
      timelineStore.upsertMessage(assistantMessage);
      timelineStore.setMessageStreaming(assistantId, true);
    }
    // 本轮回填执行流前清空（新 id 通常为空，这里兜底防残留/复用）
    activityStore.clearStream(assistantId);

    currentWS = createChatWS(sessionId);

    currentWS.onEvent((msg: WSMessage) => {
      recordSegments(msg, assistantId);
      switch (msg.type) {
        case "connected":
          // WebSocket ready - no action needed, wsReady promise resolves
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          break;
        case "reconnecting":
          // #113 自动重连中：提示用户等待，不重置运行态（Agent 仍在服务端执行）
          sharedReconnecting.value = true;
          sharedReconnectAttempt.value = (msg.attempt as number) || 0;
          break;
        case "inject_ack":
          // #24 实时注入回执：ok=false 表示 agent 已结束，补充未送达 → 转入发送队列避免丢失
          if (msg.ok === false && msg.content) {
            const sid = sessionStore.activeSessionId;
            if (sid) {
              queueStore.enqueue(sid, msg.content);
              ElMessage.warning("Agent 已结束，补充已转入发送队列");
            }
          }
          break;
        case "progress":
          // 问题1/§4.1：规划阶段进度占位（分析需求/规划步骤）。
          // 仅写入共享规划状态，由对话区内联「规划指示器」渲染（见 ChatPanelV3）；
          // 不再写入永久 system 消息——否则对话结束后「正在分析需求」会残留（用户反馈的 bug）。
          if (msg.message) {
            sharedPlanningStatus.value = msg.message;
          }
          break;
        case "heartbeat":
          // 问题1/§4.1：规划期心跳。不刷消息（避免每 5s 刷屏），仅更新共享规划状态供空 streaming 占位显示「仍在思考」。
          sharedPlanningStatus.value = sharedPlanningStatus.value || "⏳ 正在思考…";
          break;
        case "context_hint":
          // P2-7 / P1-4 上下文提示：累积召回轮次与话题
          if (msg.hint) {
            sharedContextUsage.value.retrievedTurns = msg.hint.turnCount || 0;
            if (msg.hint.topics?.length) {
              const merged = [...sharedContextUsage.value.topics];
              for (const t of msg.hint.topics) {
                if (!merged.includes(t)) merged.push(t);
              }
              sharedContextUsage.value.topics = merged.slice(0, 8);
            }
          }
          break;
        case "context_usage":
          // P2-7 上下文用量统计：按来源拆分的 token 估算
          if (msg.usage) {
            sharedContextUsage.value = { ...sharedContextUsage.value, ...msg.usage };
          }
          break;
        case "plan_resplit":
          // #113 计划动态调整：合并新步骤到任务面板，不清空已完成步骤
          if (msg.steps && msg.steps.length > 0) {
            taskStore.mergePlanSteps(msg.steps.map((s: any) => ({
              id: s.id,
              title: s.title,
              description: s.description,
              status: s.status || "pending",
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies,
              parentStepId: s.parentStepId ?? null,
              depth: s.depth ?? 0,
              path: s.path ?? "",
            })));
            chatStore.addMessage({
              role: "system",
              content: `🔁 计划已动态调整（${msg.steps.length} 步）：${msg.reason || "根据实际执行情况重新分解"}`,
            });
          }
          break;
        case "thinking":
          // §H2：chat 期实时推理流 → 累积进对话气泡；plan/step 期推理 → 累积进右栏任务面板（G1）
          if (msg.phase === "chat") {
            if (msg.content) chatStore.appendThinking(assistantId, msg.content);
          } else {
            taskStore.setThinking(msg.phase || "step", msg.content || "", msg.stepId);
          }
          break;
        case "text":
          // 问题1/§4.1：第一个真实文本 chunk 到达，清掉规划占位状态（对话区已有正文，不再需要「思考线」）
          sharedPlanningStatus.value = "";
          // 过滤后端自动重试的提示文本（如「[重试 N/M，等待 Xs...]」），
          // 这类噪声不应刷到对话区；右栏任务面板仍保留步骤级重试详情。
          if (!isRetryNoise(msg.content || "")) {
            chatStore.appendContent(assistantId, msg.content || "");
            if (msg.content) {
              timelineStore.appendAssistantText(assistantId, msg.content);
            }
          }
          break;
        case "tool_start":
          {
            const tcId = msg.toolCallId || crypto.randomUUID();
            const needsApproval = msg.requiresApproval || false;
            const tName = msg.toolName || "未知工具";
            activeToolName.value = tName;
            activeToolStatus.value = needsApproval ? "awaiting_approval" : "running";
            chatStore.addActiveToolCall({
              id: tcId,
              name: tName,
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: needsApproval,
              status: needsApproval ? "awaiting_approval" : "running",
            });
            const stepId = msg.stepId || timelineStore.getRunningStepId();
            if (stepId) {
              timelineStore.startToolCall(stepId, tcId, tName, msg.params);
            }
            // §H2：把工具调用写进助手消息本体，对话气泡内联展示（替代 3s 消失的死路径）
            chatStore.addMessageToolCall(assistantId, {
              id: tcId,
              name: tName,
              args: JSON.stringify(msg.params ?? {}),
            });
          }
          break;
        case "tool_end":
          if (msg.toolCallId) {
            const result = msg.result as ToolResult;
            const success = result?.success === false ? false : true;
            chatStore.updateActiveToolCall(msg.toolCallId, {
              status: success ? "success" : "error",
              result: msg.result,
            });
            timelineStore.finishToolCall(msg.toolCallId, {
              success,
              output: typeof result?.output === "string"
                ? result.output
                : typeof result === "string"
                  ? result
                  : JSON.stringify(result),
              error: typeof result?.error === "string" ? result.error : undefined,
            });
            setTimeout(() => chatStore.removeActiveToolCall(msg.toolCallId!), 3000);
          }
          {
            const result = msg.result as ToolResult;
            const success = result?.success !== false;
            const output = typeof result?.output === "string"
              ? result.output
              : typeof result === "string"
                ? result
                : JSON.stringify(result);
            const errorText = typeof result?.error === "string" ? result.error : undefined;
            chatStore.addToolResult(assistantId, msg.toolName || "", {
              success,
              output: success ? output : undefined,
              error: success ? undefined : (errorText || output),
            }, msg.stepId ? {
              stepId: msg.stepId,
              stepTitle: msg.stepDescription,
              stepIndex: msg.stepIndex,
              toolCallId: msg.toolCallId,
            } : { toolCallId: msg.toolCallId });
          }
          break;
        case "error":
          {
            const friendlyMsg = friendlyErrorMessage(msg.message || "未知错误");
            error.value = friendlyMsg;
            // Issue B：错误终态也要收敛执行流里的 running 段，否则「正在思考」旋转残留
            activityStore.finalizeStream(assistantId, "error", sessionId);
            chatStore.addMessage({
              role: "system",
              content: friendlyMsg,
            });
            chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
            chatStore.setStreaming(false);
            isRunning.value = false;
            if (!taskStore.plan?.planId) {
              currentWS?.close();
              currentWS = null;
            }
          }
          break;
        case "task_plan":
          if (msg.steps && msg.steps.length > 0) {
            // 类型化接收（TaskPlanStep，§4.1.1），消灭 as any
            taskStore.setPlan(msg.planId || "");
            taskStore.setPlanSteps(msg.steps);
            // 时间线保留轻量步骤索引（id/index/title/status）
            timelineStore.ensurePlanSteps(msg.planId || "", msg.steps.map((s) => ({
              id: s.id,
              index: s.index,
              title: s.title,
              status: s.status || "pending",
            })));
          }
          break;
        case "interrupt":
          // HITL 统一中断-恢复（§4.6）：存入 store 由 InterruptCard 渲染，用户操作后回传 interrupt_result
          if (msg.interruptId) {
            taskStore.setInterrupt({
              interruptId: msg.interruptId,
              stepId: msg.stepId,
              planId: msg.planId,
              kind: msg.kind || "confirm",
              title: msg.title || "需要你的确认",
              message: msg.message,
              options: msg.options,
              allowCustom: msg.allowCustom,
              mask: msg.mask,
              placeholder: msg.placeholder,
              impact: msg.impact,
              riskLevel: (msg.riskLevel as "safe" | "risky" | "dangerous" | undefined) || undefined,
              // §4.8.2：core 按权限档位裁决本次是否可「记住」，前端据此显隐勾选框
              allowRemember: msg.allowRemember,
            });
            activeToolStatus.value = "awaiting_approval";
          }
          break;
        case "task_plan_confirm":
          taskStore.setPlanConfirming(true, {
            stepsCount: msg.stepsCount || 0,
            pendingCount: msg.pendingCount || 0,
            pendingSteps: msg.pendingSteps || [],
          });
          // 缓解“一步卡三步”误判：确认框在右侧面板，聊天区给出引导提示
          chatStore.addMessage({
            role: "system",
            content: `⚠️ 已生成执行计划（共 ${msg.stepsCount || 0} 步，${msg.pendingCount || 0} 步需确认），请在右侧「任务」面板点击确认或取消，Agent 正在等待您的确认。`,
          });
          break;
        case "task_step":
          if (msg.stepId) {
            // §4.1 多任务修复：登记本条任务响应的脏气泡 id（首个步骤事件即登记，幂等），
            // 供 ChatPanelV3 按 id 精确隐藏，避免多任务连续会话时误藏旧任务、漏显新任务原始文本。
            taskStore.markTaskMessage(assistantId);
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
            timelineStore.updateStep(msg.stepId, {
              status: (msg.status as TimelineStepItem["status"]) || "running",
              finalSummary: typeof msg.result === "string" ? msg.result : undefined,
              expanded: msg.status === "running",
            });

            if (msg.status === "running") {
              // 步骤首次开始(running 且无重试噪声)才向对话区注入步骤头；
              // 重试触发的 running 事件(detail 为「第 N 次重试…」)只刷新右栏，避免步骤头与错误被重复刷屏。
              if (!isRetryNoise(msg.detail || "")) {
                const step = taskStore.steps.find((s) => s.id === msg.stepId);
                const stepTitle = step?.title || `步骤 ${(msg.stepIndex || 0) + 1}`;
                timelineStore.revealStep(msg.stepId, true);
                chatStore.appendContent(assistantId, `\n${"\u2063STEP\u2063"}:id:${msg.stepId}:title:${stepTitle.replace(/\u2063/g, "")}${"\u2063"}\n`);
                // 重试过程的多行错误文案属于噪声，仅写入右栏步骤详情，不刷到对话区
                if (msg.detail && !isRetryNoise(msg.detail)) {
                  timelineStore.appendStepText(msg.stepId, `${msg.detail}\n\n`);
                  chatStore.appendContent(assistantId, `${msg.detail}\n\n`);
                }
              } else {
                // 重试中：仅让右栏感知该步骤处于重试态(步骤 detail 已由 updateStep 写入)
                timelineStore.revealStep(msg.stepId, true);
              }
            } else if (msg.status === "completed") {
              timelineStore.revealStep(msg.stepId, false);
              if (msg.detail) {
                timelineStore.appendStepText(msg.stepId, `${msg.detail}\n\n`);
                chatStore.appendContent(assistantId, `${msg.detail}\n\n`);
              }
            } else if (msg.status === "failed") {
              const step = taskStore.steps.find((s) => s.id === msg.stepId);
              const stepTitle = step?.title || `步骤 ${(msg.stepIndex || 0) + 1}`;
              // 取首行作为失败原因（剥离「步骤失败: 」前缀），人话化后只给对话区一条简洁提示，
              // 不再把「已尝试 N 次同方式重试 + M 次替代方式」等多行错误重复刷给用户；
              // 完整的失败原因会由随后的 task_pause 事件在对话区一次性清晰告知。
              const rawDetail = msg.detail || "未知错误";
              const reasonLine = rawDetail.split("\n")[0].replace(/^步骤失败:\s*/, "");
              timelineStore.revealStep(msg.stepId, true);
              timelineStore.appendStepText(msg.stepId, `${rawDetail}\n\n`);
              chatStore.appendContent(assistantId, `⚠️ 步骤「${stepTitle}」执行失败：${friendlyErrorMessage(reasonLine)}\n\n`);
            }
          }
          break;
        case "task_pause":
          activityStore.finalizeStream(assistantId, "error", sessionId);
          taskStore.setPause(msg.reason || "step_failed", msg.message || "");
          // 暂停原因直接在对话区呈现，避免用户只从右侧面板黄色横幅感知异常
          {
            const pauseReason = msg.message || "任务执行已暂停";
            chatStore.addMessage({
              role: "system",
              content: `⚠️ 任务暂停：${friendlyErrorMessage(pauseReason)}`,
            });
          }
          // 暂停时停止 streaming，让 UI 恢复可交互
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          currentWS?.close();
          currentWS = null;
          break;
        case "task_done":
          // G4 结构化总结：仅当为结构化 TaskSummary 对象时存入 store（字符串兼容旧端，仅聊天区 SUMMARY 文本生效）
          if (msg.summary && typeof msg.summary !== "string") {
            taskStore.setSummary(msg.summary);
            // Issue C：写入逐轮容器（按本回合助手消息 id），供对话区该轮末尾渲染
            taskStore.setRoundSummary(assistantId, msg.summary);
            // #25：本轮总结落库，刷新后回放
            saveRoundSummary(sessionId, assistantId, msg.summary);
          }
          activityStore.finalizeStream(assistantId, "done", sessionId);
          taskStore.setDone();
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          chatStore.setPendingConfirmation(null);
          if (msg.status === "cancelled") {
            // 隐藏问题 2：仅清掉「本回合」的逐轮汇总，不波及其他轮次（clear() 已不再动 roundSummaries）
            taskStore.clearRoundSummary(assistantId);
            taskStore.clear();
            // 计划被取消时不关闭 WS，允许用户继续对话
          } else {
            currentWS?.close();
            currentWS = null;
          }
          projectStore.loadFileTree();
          // §18.7 N2：任务结束后刷新「变更记录」面板
          projectStore.bumpChangesVersion();
          break;
        case "task_simple":
          // P2-1 简单任务信号：无 Plan，标记已完成态，让 TaskPanel 展示「简单任务·已完成」卡片
          taskStore.setSimpleTaskDone(true);
          activityStore.finalizeStream(assistantId, "done", sessionId);
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          // #26 排序修复：task_simple 现由后端在 done **之前**发出；此处不再关闭 WS，
          // 交给随后的 done 统一收尾（否则会抢先断开、丢掉仍在途的 round_summary / done）。
          break;
        case "file_changed":
          projectStore.loadFileTree();
          // §18.7 N2：通知「变更记录」面板同步刷新 git 状态（原先只刷左列文件树，变更记录不更新）
          projectStore.bumpChangesVersion();
          if (msg.path) {
            projectStore.loadFileContent(msg.path);
          }
          // §6.3/§6.10:累积文件改动供 Inline Diff 逐条 accept/reject
          if (msg.path && msg.diff != null) {
            taskStore.addFileDiff({
              path: msg.path,
              operation: msg.operation || 'modify',
              oldContent: msg.oldContent || '',
              newContent: msg.newContent || '',
              diff: msg.diff,
              additions: msg.additions || 0,
              deletions: msg.deletions || 0,
            });
          }
          break;
        case "cost_update":
          // §10.7 成本透明:累积成本标签
          taskStore.setCost({
            inputTokens: msg.inputTokens || 0,
            outputTokens: msg.outputTokens || 0,
            estimatedCostUsd: msg.estimatedCostUsd || 0,
          });
          break;
        case "stuck_warning":
          // §10.7 停滞告警
          taskStore.setStuckWarning(msg.message || "任务可能卡死");
          break;
        case "server_log":
          // P0 实时日志流：后端运行时日志转发到 LogPanel
          pushServerLog(msg.level || "info", msg.message || "", msg.timestamp);
          break;
        case "trace":
          // 能力 B：Agent 循环轨迹转发到 TracePanel（落库已由后端 agent-service 完成）
          if (msg.entry) pushTrace(msg.entry);
          break;
        case "round_summary":
          // 问题1：轮末大模型生成的本轮对话结构化总结，写入逐轮容器（覆盖 done 的本地兜底）
          if (msg.summary && msg.messageId) {
            taskStore.setRoundSummary(msg.messageId, msg.summary as TaskSummary);
            // #25：本轮总结落库，刷新后回放
            saveRoundSummary(sessionId, msg.messageId, msg.summary);
          }
          break;
        case "trust_list":
          // 信任管理面板数据回传（§4.8.2）
          sharedTrustGrants.value = Array.isArray(msg.grants) ? msg.grants : [];
          break;
        case "done":
          activityStore.finalizeStream(assistantId, "done", sessionId);
          // Issue C：简单模式无 task_done，这里合成「本轮处理结果汇总」写入逐轮容器
          if (!taskStore.roundSummaries.has(assistantId)) {
            taskStore.setRoundSummary(assistantId, buildSimpleSummary(assistantId));
          }
          // #25：本轮总结落库（同源 SQLite），刷新后由 activity.load 回放，避免总结卡丢失
          {
            const sum = taskStore.roundSummaries.get(assistantId);
            if (sum) saveRoundSummary(sessionId, assistantId, sum);
          }
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          chatStore.setPendingConfirmation(null);
          // H1（§18.6.1）：取消导致的结束需明确告知用户，避免与「正常完成」混淆
          if (msg.cancelled) {
            chatStore.addMessage({ role: "system", content: "⚠️ 任务已被用户取消。" });
          }
          projectStore.loadFileTree();
          // §18.7 N2：任务结束后刷新「变更记录」面板
          projectStore.bumpChangesVersion();
          currentWS?.close();
          currentWS = null;
          break;
        case "close":
          // WebSocket 意外关闭时的兜底清理
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          if (isRunning.value) {
            activityStore.finalizeStream(assistantId, "error", sessionId);
            chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
            chatStore.setStreaming(false);
            isRunning.value = false;
            stopElapsedTimer();
            activeToolName.value = "";
            activeToolStatus.value = "";
            chatStore.setPendingConfirmation(null);
            currentWS = null;
          }
          break;
        default:
          break;
      }
    });

    try {
      // 等待 WebSocket 连接就绪后再发送 HTTP 请求，确保 task_plan 等事件不丢失。
      // 加 15s 超时，避免握手卡住导致 isRunning 永久为 true（死锁）。
      await withTimeout(currentWS.whenReady(), 15000, "WebSocket 连接");

      const res = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          sessionId,
          assistantId,
          message: messageContent,
          config: {
            providerId: provider.id,
            apiKey: provider.apiKey,
            model: provider.model,
            baseURL: provider.baseURL,
            maxTurns: settingsStore.settings.maxTurns,
            toolTimeout: settingsStore.settings.toolTimeout,
            maxContextTokens: settingsStore.settings.maxContextTokens,
            projectPath: projectStore.rootPath || "",
            execution: settingsStore.settings.execution,
            // §4.8 权限策略：档位 + 监督粒度 + 各命令细项覆盖必须随每条消息下发，
            // 后端 agent 按目录常驻复用，靠这三个字段热更新门禁策略
            permissionPreset: settingsStore.settings.permissionPreset,
            supervision: settingsStore.settings.supervision,
            toolPermissions: settingsStore.settings.toolPermissions,
          },
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "请求失败");
      }
    } catch (err) {
      chatStore.updateMessage(assistantId, {
        content: `请求失败: ${err instanceof Error ? err.message : String(err)}`,
        streaming: false,
      });
      chatStore.setStreaming(false);
      isRunning.value = false;
      stopElapsedTimer();
      currentWS?.close();
      currentWS = null;
    }
  }

  /** 取消指定（或当前）会话的任务：通知后端并关闭 WS，重置运行态 */
  async function cancelSession(sessionId?: string) {
    const targetSessionId = sessionId || sessionStore.activeSessionId || undefined;
    if (targetSessionId) {
      try {
        await fetch("/api/chat/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getAuthHeaders() },
          body: JSON.stringify({ sessionId: targetSessionId }),
        });
      } catch { /* ignore */ }
    }
    if (currentWS) {
      currentWS.sendCancel();
      currentWS.close();
      currentWS = null;
    }
    error.value = null;
    isRunning.value = false;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setStreaming(false);
    chatStore.setPendingConfirmation(null);
  }

  /** 取消当前正在进行的请求（等价于 cancelSession 无参调用） */
  /**
   * #24 队列排空：取队首待发消息并发送。sendMessage 完成后 isRunning 翻 false，
   * 由 watch(isRunning) 再次触发本函数，递归到队列空。运行中/无会话/空队列则直接返回。
   */
  function drainNext() {
    const sid = sessionStore.activeSessionId;
    if (!sid || isRunning.value) return;
    queueStore.load(sid);
    const item = queueStore.dequeue(sid);
    if (!item) return;
    void sendMessage(item.content, item.images as ChatInputImage[] | undefined);
  }

  /** #24 输入卡「指定发送」：空闲直接发；运行中则经 WS 实时注入（场景1 补充/纠错） */
  async function sendNowContent(content: string, images?: { dataUrl: string }[]) {
    const sid = sessionStore.activeSessionId;
    if (!sid) {
      ElMessage.warning("请先选择工作目录再发送");
      return;
    }
    if (!isRunning.value) {
      await sendMessage(content, images as ChatInputImage[] | undefined);
      return;
    }
    // 运行中「指定发送」= 实时注入（#24 Tier B）：推给运行中 core AgentLoop，下一轮并入上下文重新推理。
    // 本地乐观渲染用户气泡提供即时反馈；连接不可用时降级入队（恢复后优先发）。
    const imgs = images?.map((img) => ({ dataUrl: img.dataUrl }));
    const sent = currentWS?.sendRaw({ type: "inject", content }) ?? false;
    if (!sent) {
      queueStore.enqueue(sid, content, imgs, { priority: true });
      ElMessage.warning("连接未就绪，已放入发送队列（恢复后优先发送）");
      return;
    }
    chatStore.addMessage({ role: "user", content, images: imgs });
    ElMessage.success("已实时补充给正在执行的 Agent");
  }

  /** #24 队列面板某条的「立即发送」：空闲直接发该条；运行中则移出队列并实时注入 */
  function sendNow(itemId: string) {
    const sid = sessionStore.activeSessionId;
    if (!sid) return;
    queueStore.load(sid);
    const item = queueStore.take(sid, itemId);
    if (!item) return;
    if (!isRunning.value) {
      void sendMessage(item.content, item.images as ChatInputImage[] | undefined);
      return;
    }
    // 运行中「指定发送」= 实时注入：移出队列后推给运行中 core，下一轮并入上下文重新推理。
    const sent = currentWS?.sendRaw({ type: "inject", content: item.content }) ?? false;
    if (!sent) {
      queueStore.enqueue(sid, item.content, item.images, { priority: true });
      ElMessage.warning("连接未就绪，已放回发送队列");
      return;
    }
    chatStore.addMessage({
      role: "user",
      content: item.content,
      images: item.images?.map((img) => ({ dataUrl: img.dataUrl })),
    });
    ElMessage.success("已实时补充给正在执行的 Agent");
  }

  function cancelRequest() {
    sharedManualStop.value = true; // #24 抑制随后的队列自动排空
    void cancelSession();
  }

  /** 回应用户对危险工具的确认：发送结果并同步更新工具调用状态 */
  function confirmResponse(confirmId: string, approved: boolean) {
    currentWS?.sendRaw({ type: "confirm_result", confirmId, approved });
    const info = chatStore.pendingConfirmation;
    if (info?.toolName) {
      const matchingTool = chatStore.activeToolCalls.find(
        (t) => t.name === info.toolName && t.status === "awaiting_approval"
      );
      if (matchingTool) {
        if (approved) {
          chatStore.updateActiveToolCall(matchingTool.id, { status: "running" });
        } else {
          chatStore.updateActiveToolCall(matchingTool.id, { status: "error" });
        }
      }
    }
    activeToolStatus.value = approved ? "running" : "";
    chatStore.setPendingConfirmation(null);
  }

  /** 回应用户对整个计划的确认：发送结果，拒绝时清空任务 */
  function planConfirmResponse(approved: boolean) {
    currentWS?.sendRaw({ type: "plan_confirm_result", approved });
    taskStore.setPlanConfirming(false);
    if (!approved) {
      taskStore.clear();
    }
  }

  /**
   * 回应用户对一次中断的响应（HITL，§4.6）：通过 WS 发送 `interrupt_result` 回传后端，
   * 由 core `resolveInterrupt` 解锁 pending promise，并把响应转写为消息回流 LLM 重新推理。
   * 发送后清除本地 pending 中断态。
   */
  function submitInterrupt(resp: InterruptResponse) {
    if (!taskStore.pendingInterrupt) return;
    const id = taskStore.pendingInterrupt.interruptId;
    // m1：仅当 WS 确实发出响应后才清除本地中断卡。
    // 若连接不可用（sendRaw 返回 false），保留卡片并提示用户重试——
    // 否则会「响应静默丢弃 + 卡片消失」导致 core 仍在 awaitInterrupt 而永久挂起。
    const sent = currentWS?.sendRaw({ type: "interrupt_result", interruptId: id, result: resp }) ?? false;
    if (!sent) {
      error.value = "连接已断开，确认未能送达。请等待重连后重试。";
      return;
    }
    taskStore.clearInterrupt();
    activeToolStatus.value = "";
  }

  /** 拉取本会话「记住的授权」列表（§4.8.2 信任管理面板） */
  function fetchTrustGrants() {
    currentWS?.sendRaw({ type: "trust_list" });
  }

  /** 收回一条「记住的授权」（§4.8.2 信任管理面板），回传后由后端推送最新列表 */
  function revokeTrustGrant(toolName: string, riskClass: string) {
    currentWS?.sendRaw({ type: "trust_revoke", toolName, riskClass });
  }

  /** 清除当前全局错误提示 */
  function clearError() {
    error.value = null;
  }

  /**
   * 重新生成（V3 消息操作菜单）：以最近一次用户消息内容重新发起 Agent 请求。
   * 若当前正在运行或无历史用户消息则忽略。
   */
  /**
   * 重新生成：以给定内容（默认最近一条用户消息）重发，触发 Agent 重新回答。
   * 传入 content 时可针对「某一条具体用户提问」重新生成（问题：把重新生成放到用户问题下方，
   * 需能重发被点击的那条提问，而非永远只重发最后一条）。
   */
  async function regenerate(content?: string) {
    if (isRunning.value) return;
    const target = content ?? sharedLastUserMessage.value;
    if (!target) {
      error.value = "没有可重新生成的对话";
      return;
    }
    await sendMessage(target);
  }

  /** 清理 WebSocket 与运行态（切换会话前调用，避免事件串台） */
  function cleanupWS() {
    if (currentWS) {
      currentWS.close();
      currentWS = null;
    }
    isRunning.value = false;
    sharedReconnecting.value = false;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setStreaming(false);
    chatStore.setPendingConfirmation(null);
  }

  /**
   * 问题7/§4.7（resume 完整版）：切回仍在运行任务的会话时，重建 WS 连接订阅后续流式事件。
   * 与 sendMessage 不同：不创建新 assistant 消息（已有），只建 WS + 挂事件处理器，
   * 后续 text/task_step/tool 等事件直接追加到现有消息流。
   */
  async function resumeWS(sessionId: string) {
    if (currentWS) return; // 已有连接，不重复建
    // 找到最后一条 assistant 消息作为追加目标
    const lastAssistant = [...chatStore.messages].reverse().find((m) => m.role === "assistant");
    if (!lastAssistant) return; // 无 assistant 消息，无法续接
    const assistantId = lastAssistant.id;

    const { createChatWS } = await import("../api/chat");
    currentWS = createChatWS(sessionId);
    currentWS.onEvent((msg: WSMessage) => {
      recordSegments(msg, assistantId);
      switch (msg.type) {
        case "thinking":
          // §H2：断线重连续接时同样累积推理流（chat→气泡，plan/step→右栏）
          if (msg.phase === "chat") {
            if (msg.content) chatStore.appendThinking(assistantId, msg.content);
          } else {
            taskStore.setThinking(msg.phase || "step", msg.content || "", msg.stepId);
          }
          break;
        case "text":
          sharedPlanningStatus.value = "";
          if (!isRetryNoise(msg.content || "")) {
            chatStore.appendContent(assistantId, msg.content || "");
          }
          break;
        case "tool_start":
          {
            const tcId = msg.toolCallId || crypto.randomUUID();
            const needsApproval = msg.requiresApproval || false;
            activeToolName.value = msg.toolName || "未知工具";
            activeToolStatus.value = needsApproval ? "awaiting_approval" : "running";
            chatStore.addActiveToolCall({
              id: tcId,
              name: msg.toolName || "未知工具",
              status: needsApproval ? "awaiting_approval" : "running",
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: needsApproval,
            });
            // §H2：断线重连路径同样把工具调用写进消息本体
            chatStore.addMessageToolCall(assistantId, {
              id: tcId,
              name: msg.toolName || "未知工具",
              args: JSON.stringify(msg.params ?? {}),
            });
            if (msg.params) chatStore.appendContent(assistantId, `\n🔧 调用工具: ${msg.toolName || ""}\n`);
          }
          break;
        case "tool_end":
          {
            activeToolStatus.value = "completed";
            chatStore.updateActiveToolCall(msg.toolCallId || "", { status: "success", result: msg.result });
            // §H2：断线重连路径同样把工具结果写进消息本体（主路径已有，这里补齐）
            const result = msg.result as ToolResult | undefined;
            const success = result?.success !== false;
            chatStore.addToolResult(assistantId, msg.toolName || "", {
              success,
              output: success ? (typeof result?.output === "string" ? result.output : undefined) : undefined,
              error: success ? undefined : (typeof result?.error === "string" ? result.error : (typeof result?.output === "string" ? result.output : undefined)),
            }, msg.toolCallId ? { toolCallId: msg.toolCallId } : undefined);
            activeToolName.value = "";
            activeToolStatus.value = "";
          }
          break;
        case "task_plan":
          if (msg.planId) {
            taskStore.setPlan(msg.planId);
            // 修复：原用 updateStep 逐个置 pending，但 updateStep 只更新**已存在**的步骤 →
            // resume 时 steps 尚为空 → 任务拆分面板看不到步骤。改用 setPlanSteps 权威填充（与主路径一致）。
            if (msg.steps && msg.steps.length > 0) {
              taskStore.setPlanSteps(msg.steps);
              timelineStore.ensurePlanSteps(msg.planId, msg.steps.map((s) => ({
                id: s.id,
                index: s.index,
                title: s.title,
                status: s.status || "pending",
              })));
            }
            chatStore.addMessage({ role: "system", content: `📋 已生成执行计划（共 ${msg.steps?.length || 0} 步）` });
          }
          break;
        case "task_step":
          if (msg.stepId) {
            // §4.1 多任务修复：resume 续接时同样登记脏气泡 id（幂等），
            // 避免页面刷新中途续接的任务未被登记导致脏气泡漏藏。
            taskStore.markTaskMessage(assistantId);
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
          }
          break;
        case "task_done":
          if (msg.summary && typeof msg.summary !== "string") {
            taskStore.setSummary(msg.summary);
            taskStore.setRoundSummary(assistantId, msg.summary);
            // #25：本轮总结落库，刷新后回放
            saveRoundSummary(sessionId, assistantId, msg.summary);
          }
          taskStore.setDone();
          activityStore.finalizeStream(assistantId, "done", sessionId);
          chatStore.updateMessage(assistantId, { streaming: false });
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          currentWS?.close();
          currentWS = null;
          projectStore.loadFileTree();
          projectStore.bumpChangesVersion();
          break;
        case "done":
          activityStore.finalizeStream(assistantId, "done", sessionId);
          // Issue C：简单模式无 task_done，这里合成「本轮处理结果汇总」写入逐轮容器
          if (!taskStore.roundSummaries.has(assistantId)) {
            taskStore.setRoundSummary(assistantId, buildSimpleSummary(assistantId));
          }
          // #25：本轮总结落库（同源 SQLite），刷新后由 activity.load 回放，避免总结卡丢失
          {
            const sum = taskStore.roundSummaries.get(assistantId);
            if (sum) saveRoundSummary(sessionId, assistantId, sum);
          }
          chatStore.updateMessage(assistantId, { streaming: false });
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          if (msg.cancelled) chatStore.addMessage({ role: "system", content: "⚠️ 任务已被用户取消。" });
          projectStore.loadFileTree();
          projectStore.bumpChangesVersion();
          currentWS?.close();
          currentWS = null;
          break;
        case "error":
          error.value = msg.content || "发生错误";
          activityStore.finalizeStream(assistantId, "error", sessionId);
          chatStore.updateMessage(assistantId, { streaming: false });
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          currentWS?.close();
          currentWS = null;
          break;
        case "close":
          sharedReconnecting.value = false;
          if (isRunning.value) {
            activityStore.finalizeStream(assistantId, "error", sessionId);
            chatStore.updateMessage(assistantId, { streaming: false });
            chatStore.setStreaming(false);
            isRunning.value = false;
            stopElapsedTimer();
          }
          currentWS = null;
          break;
        case "file_changed":
          projectStore.loadFileTree();
          projectStore.bumpChangesVersion();
          if (msg.path) projectStore.loadFileContent(msg.path);
          if (msg.path && msg.diff != null) {
            taskStore.addFileDiff({
              path: msg.path,
              operation: msg.operation || 'modify',
              oldContent: msg.oldContent || '',
              newContent: msg.newContent || '',
              diff: msg.diff,
              additions: msg.additions || 0,
              deletions: msg.deletions || 0,
            });
          }
          break;
        case "cost_update":
          taskStore.setCost({
            inputTokens: msg.inputTokens || 0,
            outputTokens: msg.outputTokens || 0,
            estimatedCostUsd: msg.estimatedCostUsd || 0,
          });
          break;
        case "stuck_warning":
          taskStore.setStuckWarning(msg.message || "任务可能卡死");
          break;
        case "server_log":
          pushServerLog(msg.level || "info", msg.message || "", msg.timestamp);
          break;
        case "trace":
          if (msg.entry) pushTrace(msg.entry);
          break;
        case "round_summary":
          // 问题1：轮末大模型生成的本轮对话结构化总结，写入逐轮容器（覆盖 done 的本地兜底）
          if (msg.summary && msg.messageId) {
            taskStore.setRoundSummary(msg.messageId, msg.summary as TaskSummary);
            // #25：本轮总结落库，刷新后回放
            saveRoundSummary(sessionId, msg.messageId, msg.summary);
          }
          break;
        case "interrupt":
          if (msg.interruptId) {
            // 复用闭包已捕获的 taskStore（resumeWS 是定义在 useAgent 内的闭包，可直接访问）；
            // 字段对齐主流程 sendMessage 的 interrupt 分支，确保 InterruptCard 正常渲染。
            taskStore.setInterrupt({
              interruptId: msg.interruptId,
              stepId: msg.stepId,
              planId: msg.planId,
              kind: msg.kind || "confirm",
              title: msg.title || "需要你的确认",
              message: msg.message,
              options: msg.options,
              allowCustom: msg.allowCustom,
              mask: msg.mask,
              placeholder: msg.placeholder,
              impact: msg.impact,
              riskLevel: (msg.riskLevel as "safe" | "risky" | "dangerous" | undefined) || undefined,
              allowRemember: msg.allowRemember,
            });
            activeToolStatus.value = "awaiting_approval";
          }
          break;
        default:
          break;
      }
    });
    isRunning.value = true;
    startElapsedTimer();
    chatStore.setStreaming(true);
    chatStore.updateMessage(assistantId, { streaming: true });
    await withTimeout(currentWS.whenReady(), 15000, "WebSocket 连接");
  }

  /**
   * P2 斜杠命令分发：解析 /cmd args 并本地处理（不发给 LLM）。
   * 支持的命令：/clear /model /session /help /rules。
   */
  async function handleSlashCommand(raw: string) {
    const parts = raw.slice(1).split(/\s+/).filter(Boolean);
    const cmd = (parts[0] || "").toLowerCase();
    const args = parts.slice(1);
    const reply = (text: string) => chatStore.addMessage({ role: "system", content: text });

    switch (cmd) {
      case "clear":
        chatStore.clearMessages();
        taskStore.clear();
        reply("🧹 已清空当前会话的对话与任务面板。");
        break;
      case "model":
        await handleModelCommand(args, reply);
        break;
      case "session":
        await handleSessionCommand(args, reply);
        break;
      case "rules":
        await handleRulesCommand(reply);
        break;
      case "help":
        reply(
          "可用命令：\n" +
          "  /clear            清空当前会话的对话与任务面板\n" +
          "  /model            切换/设置模型（/model 列出并循环切换，/model <id> 指定）\n" +
          "  /session          查看会话列表（/session new 新建，/session <序号或id> 切换）\n" +
          "  /rules            读取当前工作目录下的项目规则文件\n" +
          "  /help             显示本帮助\n" +
          "提示：在输入框输入 @ 可唤起文件选择，把文件内容注入到消息中。",
        );
        break;
      default:
        reply(`未知命令：/${cmd}\n输入 /help 查看可用命令。`);
    }
  }

  /** /model：列出并切换或指定当前厂商模型 */
  async function handleModelCommand(args: string[], reply: (t: string) => void) {
    const provider = settingsStore.activeProvider;
    if (!provider) {
      reply("未配置模型提供商，请先在设置中选择一个厂商。");
      return;
    }
    const models = provider.models && provider.models.length
      ? provider.models
      : [{ id: provider.model, name: provider.model }];
    if (args.length === 0) {
      const idx = models.findIndex((m) => m.id === provider.model);
      const next = models[(idx + 1) % models.length] || models[0];
      settingsStore.setActiveModel(next.id);
      await settingsStore.saveToServer();
      reply(`🔁 已切换到模型：${next.name}（${next.id}）\n可用模型：${models.map((m) => m.name).join("、")}`);
      return;
    }
    const target = args.join(" ");
    const found = models.find((m) => m.id === target || m.name === target);
    if (found) {
      settingsStore.setActiveModel(found.id);
      await settingsStore.saveToServer();
      reply(`✅ 已设置模型：${found.name}（${found.id}）`);
    } else {
      reply(`未找到模型「${target}」。可用模型：${models.map((m) => `${m.name}(${m.id})`).join("、")}`);
    }
  }

  /** /session：列出 / 新建 / 切换会话 */
  async function handleSessionCommand(args: string[], reply: (t: string) => void) {
    if (args.length === 0 || args[0] === "list") {
      const list = sessionStore.sessions
        .map((s, i) => `${i + 1}. ${s.name}${s.id === sessionStore.activeSessionId ? " (当前)" : ""}`)
        .join("\n");
      reply(`会话列表：\n${list || "（暂无会话）"}\n使用 /session new 新建，/session <序号或id> 切换。`);
      return;
    }
    if (args[0] === "new") {
      const name = args.slice(1).join(" ") || `会话 ${(sessionStore.sessions.length || 0) + 1}`;
      const ws = projectStore.rootPath || (await projectStore.fetchDefaultWorkspace());
      const session = await sessionStore.createSession(name, ws, settingsStore.activeProvider?.model || "unknown");
      await sessionStore.switchSession(session.id);
      activityStore.reset();
      reply(`✅ 已新建并切换到会话：${session.name}`);
      return;
    }
    const key = args[0];
    let target = sessionStore.sessions.find((s) => s.id === key);
    if (!target) {
      const idx = parseInt(key, 10);
      if (!Number.isNaN(idx) && idx >= 1 && idx <= sessionStore.sessions.length) {
        target = sessionStore.sessions[idx - 1];
      }
    }
    if (target) {
      await sessionStore.switchSession(target.id);
      activityStore.reset();
      reply(`✅ 已切换到会话：${target.name}`);
    } else {
      reply(`未找到会话「${key}」。使用 /session list 查看全部会话。`);
    }
  }

  /** /rules：读取当前工作目录下的项目规则文件 */
  async function handleRulesCommand(reply: (t: string) => void) {
    const root = projectStore.rootPath;
    if (!root) {
      reply("尚未设置工作目录，无法读取项目规则。请先在右上角选择工作目录。");
      return;
    }
    const candidates = [
      ".aitool/rules.md", ".aitoolrc", ".cursorrules",
      ".windsurfrules", "CLAUDE.md", "AGENTS.md", "README.md",
    ];
    for (const rel of candidates) {
      const path = `${root}/${rel}`;
      try {
        const res = await fetch(`/api/project/file?path=${encodeURIComponent(path)}${sessionQuery()}`, {
          headers: { ...getAuthHeaders() },
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.content === "string" && data.content.trim()) {
            reply(`📋 项目规则（${rel}）：\n\n${data.content.slice(0, 4000)}`);
            return;
          }
        }
      } catch { /* ignore */ }
    }
    reply("未在当前工作目录找到项目规则文件（已尝试 .aitool/rules.md / .aitoolrc / .cursorrules / .windsurfrules / CLAUDE.md / AGENTS.md / README.md）。");
  }

  /** 返回当前会话 id 的 query 串（供 /api/project/file 做越界保护） */
  function sessionQuery(): string {
    const id = sessionStore.activeSessionId;
    return id ? `&workspaceId=${encodeURIComponent(id)}` : "";
  }

  /**
   * P2 @文件提及：扫描 outgoing 文本中的 @相对路径 引用，解析为工作区内的真实文件，
   * 拉取内容并追加为 fenced 代码块。无法解析的 @引用保持原样（不当作文件）。
   */
  async function resolveMentions(text: string): Promise<string> {
    if (!sessionStore.activeSessionId) return text;
    const re = /(^|\s)@([^\s@]+)/g;
    const matches = [...text.matchAll(re)];
    if (!matches.length) return text;

    const injected: string[] = [];
    const seen = new Set<string>();
    for (const m of matches) {
      const token = m[2];
      const abs = resolveFilePath(token);
      if (!abs || seen.has(abs)) continue;
      seen.add(abs);
      try {
        const res = await fetch(`/api/project/file?path=${encodeURIComponent(abs)}${sessionQuery()}`, {
          headers: { ...getAuthHeaders() },
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.content === "string" && data.content.length > 0) {
            const lang = langFromPath(abs);
            injected.push(`--- 引用文件：${token} ---\n\`\`\`${lang}\n${data.content}\n\`\`\``);
          }
        }
      } catch { /* ignore */ }
    }
    if (injected.length === 0) return text;
    return `${text}\n\n${injected.join("\n\n")}`;
  }

  /** 在文件树中按相对路径/文件名解析出绝对路径 */
  function resolveFilePath(token: string): string | null {
    const norm = token.replace(/\\/g, "/");
    const find = (items: ProjectFile[]): string | null => {
      for (const it of items) {
        if (it.type === "file") {
          const p = it.path.replace(/\\/g, "/");
          if (p === norm || p.endsWith("/" + norm) || it.name === norm) return p;
        }
        if (it.children && it.children.length) {
          const r = find(it.children);
          if (r) return r;
        }
      }
      return null;
    };
    return find(projectStore.files);
  }

  /** 由扩展名推断 markdown 代码块语言提示 */
  function langFromPath(abs: string): string {
    const ext = abs.split(".").pop()?.toLowerCase() || "";
    const map: Record<string, string> = {
      ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
      vue: "vue", json: "json", md: "markdown", py: "python", java: "java", go: "go", rs: "rust",
      c: "c", cpp: "cpp", h: "c", hpp: "cpp", html: "html", css: "css", scss: "scss", less: "less",
      sh: "bash", zsh: "bash", yml: "yaml", yaml: "yaml", toml: "toml", xml: "xml", sql: "sql",
      txt: "text",
    };
    return map[ext] || "";
  }

  return {
    isReady: readonly(isReady),
    isRunning: readonly(isRunning),
    elapsed: readonly(elapsed),
    activeToolName: readonly(activeToolName),
    activeToolStatus: readonly(activeToolStatus),
    error: readonly(error),
    contextUsage: readonly(sharedContextUsage),
    reconnecting: readonly(sharedReconnecting),
    reconnectingAttempt: readonly(sharedReconnectAttempt),
    planningStatus: readonly(sharedPlanningStatus),
    initialize,
    sendMessage,
    sendNowContent,
    sendNow,
    cancelRequest,
    confirmResponse,
    planConfirmResponse,
    submitInterrupt,
    fetchTrustGrants,
    revokeTrustGrant,
    trustGrants: readonly(sharedTrustGrants),
    clearError,
    regenerate,
    cleanupWS,
    cancelSession,
    resumeWS,
  };
}

/**
 * 判断一段文本是否为「自动重试噪声」。
 *
 * 后端 agent-loop 在 LLM 限流/临时错误时会自动重试，并通过以下渠道把重试过程
 * 透传给前端：
 *  - `text` 事件：`\n[重试 N/M，等待 Xs...]`
 *  - `task_step`(running) 的 detail：`第 N 次重试: <error>`
 *  - `task_step`(failed) 的 detail：`...已尝试 N 次同方式重试 + M 次替代方式。`
 *
 * 这些文本是过程噪声，不应重复刷到对话区；用户只需在最后看到一次「失败原因」
 * （由 task_pause 事件给出）。右栏任务面板仍保留步骤级重试详情，不丢失信息。
 *
 * @param text 待判断的文本
 * @returns 是否为重试噪声
 */
function isRetryNoise(text: string): boolean {
  if (!text) return false;
  return (
    /\[重试\s*\d+\/\d+，等待\s*\d+s\.\.\.\]/.test(text) ||
    /第\s*\d+\s*次重试/.test(text) ||
    /已尝试\s*\d+\s*次同方式重试/.test(text)
  );
}

/**
 * 将后端/模型的原始错误字符串转换为对用户友好的中文提示。
 *
 * 针对常见错误（401/403/404/429/超时/网络不可达等）返回对应的排查建议，
 * 无法归类时回退为 `模型调用失败: <原始信息>`。
 *
 * @param raw 原始错误消息
 * @returns 人话化的错误提示
 */
function friendlyErrorMessage(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("invalid api key") || lower.includes("incorrect api key")) {
    return "API Key 无效，请在右上角设置中配置正确的模型 API Key";
  }
  if (lower.includes("403") || lower.includes("forbidden")) {
    return "API 访问被拒绝，请检查 API Key 权限或模型可用性";
  }
  if (lower.includes("404") || lower.includes("not found") || lower.includes("model not found")) {
    return "模型不存在，请在设置中更换模型名称或检查 baseURL 是否正确";
  }
  if (lower.includes("429") || lower.includes("rate") || lower.includes("too many requests")) {
    return "请求过于频繁，请稍后重试或切换模型";
  }
  if (lower.includes("econnrefused") || lower.includes("connection refused") || lower.includes("cannot connect")) {
    return "无法连接模型服务，请检查 baseURL 地址是否正确，或网络是否可达";
  }
  if (lower.includes("timeout") || lower.includes("etimedout")) {
    return "模型响应超时，请检查网络连接或切换模型重试";
  }
  if (lower.includes("fetch failed") || lower.includes("network")) {
    return "网络连接失败，请检查 baseURL 是否正确，或模型服务是否可用";
  }
  return `模型调用失败: ${raw}`;
}
