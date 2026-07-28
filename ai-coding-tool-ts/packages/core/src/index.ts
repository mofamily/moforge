/**
 * AI Coding Tool - Core Engine
 * 
 * 核心接口定义，所有实现基于此抽象。
 * Phase 1: LLM Provider   → 简单对话
 * Phase 2: Tool Registry   → Agent 工具调用
 * Phase 3: Context Manager → 项目上下文
 * Phase 4: Desktop IPC     → 桌面应用通信
 */

// ============================================================
// LLM Provider
// ============================================================

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ContentBlock[];
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  name?: string;
  /** 消息唯一 ID（持久化时使用；内存态可空） */
  id?: string;
  /** 消息时间戳（毫秒） */
  timestamp?: number;
  /** 软关联的任务计划 ID（回放时联动该回复由哪个 Plan 产出，可空） */
  planId?: string;
}

export interface ContentBlock {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
}

export interface ChatOptions {
  model: string;
  maxTokens?: number;
  temperature?: number;
  tools?: ToolDefinition[];
  stream?: boolean;
  proxy?: string; // HTTP/HTTPS proxy URL (e.g. http://proxy.company.com:8080)
  signal?: AbortSignal; // §18.6.1 H1: 取消信号,透传到底层 fetch 以中断流式请求
}

export interface ChatChunk {
  content: string;
  /** 当前 chunk 中的工具调用片段（跨 chunk 聚合后的完整状态） */
  toolCalls?: ToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length' | null;
  /** 推理过程（部分 Provider 如 o1 / DeepSeek-R1 / Qwen-QwQ 在 content 之前先吐 reasoning，用于 G1 深度思考零成本复用） */
  reasoning_content?: string;
  /** 用量统计（成本透明 §10.7）：Provider 返回的 token 用量，缺失时由 AgentLoop 估算 */
  usage?: { promptTokens?: number; completionTokens?: number };
}

export interface LLMProvider {
  /** 流式对话 */
  chat(messages: Message[], options: ChatOptions): AsyncIterable<ChatChunk>;
  
  /** 计算 token 数 */
  countTokens(messages: Message[], model: string): Promise<number>;
  
  /** 是否支持 Function Calling */
  supportsFunctionCalling(): boolean;
}

// ============================================================
// Tool System
// ============================================================

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

export type RiskLevel = 'safe' | 'moderate' | 'dangerous';

export interface Tool {
  definition: ToolDefinition;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  handler: (params: Record<string, unknown>, context: ToolContext) => Promise<ToolResult>;
}

export interface ToolContext {
  /** 工具执行的工作区根目录，用于安全路径校验 */
  workspacePath: string;
  /** 当前会话 ID */
  sessionId: string;
  /**
   * 当前会话的 LLM Provider（§4.6.2，供 image_describe 等多模态工具调用）。
   * 可选：历史回放/测试场景构造 context 时可能不传。
   */
  provider?: LLMProvider;
  /** 当前会话使用的模型名（供工具按需传入 provider.chat） */
  model?: string;
  /**
   * 文件工具写/改/删后回调（§6.3/§6.10）：携带旧/新内容，由 AgentLoop 转为 file_changed 事件。
   * 可选——历史回放/测试场景构造 context 时可能不传。
   */
  onFileChanged?: (path: string, operation: 'create' | 'modify' | 'delete', oldContent: string, newContent: string) => void;
}

export interface ToolResult {
  success: boolean;
  output: string;
  error?: string;
  metadata?: Record<string, unknown>;
}

// ============================================================
// Agent Loop
// ============================================================

export interface AgentState {
  turns: number;
  maxTurns: number;
  status: 'idle' | 'thinking' | 'acting' | 'done' | 'error' | 'paused';
}

export type AgentEvent =
  | { type: 'text'; content: string }
  | { type: 'tool_start'; toolCallId: string; toolName: string; params: Record<string, unknown>; riskLevel: RiskLevel; requiresApproval: boolean }
  | { type: 'tool_end'; toolCallId: string; toolName: string; result: ToolResult }
  | { type: 'tool_approval_request'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done'; cancelled?: boolean }
  | { type: 'context_info'; metadata: { topicsReferenced: string[]; turnsRetrieved: number[]; tokenBreakdown: Record<string, number> } }
  // Task plan events
  | { type: 'task_plan'; planId: string; steps: TaskPlanStep[] }
  | { type: 'task_plan_confirm'; planId: string; stepsCount: number }
  | { type: 'task_step'; planId: string; stepId: string; stepIndex: number; status: 'running' | 'completed' | 'failed' | 'skipped'; detail?: string; result?: string; /** 重试次数（0 表示首次尝试，>0 表示第 N 次重试；前端 TaskStepNode 据此展示「重试 N」，L1/§18.6.9） */ retryCount?: number }
  | { type: 'task_pause'; planId: string; stepId: string; reason: string; message: string }
  | { type: 'task_done'; planId: string; status?: string; summary?: string | TaskSummary }
  /** 计划动态调整/再拆分：执行中发现需重排步骤时下发（前端合并刷新任务面板） */
  | { type: 'plan_resplit'; planId: string; steps: TaskPlanStep[]; reason?: string }
  /** 规划/步骤推理（G1）：phase='plan' 由 Web 在 planner 后产出；phase='step' 由 core 每步 running 时产出（§4.3.5） */
  | { type: 'thinking'; phase: 'plan' | 'step' | 'chat'; stepId?: string; content: string }
  /** 统一中断-恢复（HITL，决策①）：confirm/choice/input 共用一条通道（§4.6） */
  | { type: 'interrupt'; interruptId: string; stepId?: string; planId?: string; kind: 'confirm' | 'choice' | 'input'; title: string; message?: string; options?: { id: string; label: string }[]; allowCustom?: boolean; mask?: boolean; placeholder?: string; riskLevel?: 'safe' | 'risky' | 'dangerous'; /** 高危影响说明（§4.8）：执行该操作可能的不可逆后果，前端红色/琥珀警示 */ impact?: string }
  // ---- 协议预留（§5.1.1）：并行 agent 泳道 / 子任务 / 增量参数 / 进度 / 成本停滞 ----
  // 以下事件当前为「协议预留」——core AgentLoop 为单 agent 串行，尚未 emit；
  // 提前把事件类型钉进协议，供后续多 agent / 可观测性扩展时直接使用，避免协议二次分裂。
  /** 嵌套子任务开始（像 Task agent 派生）；depth 为嵌套层级（0=根），parentStepId 锚定父步骤 */
  | { type: 'subtask_start'; subtaskId: string; parentStepId?: string; name: string; summary: string; depth: number }
  /** 嵌套子任务结束；status 终态 + 可选结果/错误 */
  | { type: 'subtask_end'; subtaskId: string; status: 'success' | 'error' | 'cancelled'; result?: string; error?: string }
  /** 工具参数增量（边解析边推，用于长 diff / 大 JSON 的流式预览） */
  | { type: 'tool_params_delta'; toolCallId: string; delta: string }
  /** 工具执行中（子命令行脉冲 + 实时输出切片） */
  | { type: 'tool_progress'; toolCallId: string; stdout?: string; stderr?: string; exitCode?: number; linesEmitted?: number }
  /** 成本透明（§10.7）：每会话累计 token 与估算成本（美元） */
  | { type: 'cost_update'; sessionId: string; inputTokens: number; outputTokens: number; estimatedCostUsd: number }
  /** 停滞告警（§10.7）：某步骤超阈值无进展时提示「疑似卡死」 */
  | { type: 'stuck_warning'; stepId?: string; stuckSeconds: number; hint: string }
  /** 文件改动（§6.3/§6.10）：文件工具写/改/删后下发，携带 unified diff 供 Inline Diff 逐条 accept/reject */
  | { type: 'file_changed'; path: string; operation: 'create' | 'modify' | 'delete'; oldContent: string; newContent: string; diff: string; additions: number; deletions: number };

/** 中断种类（confirm 授权 / choice 选项 / input 自由录入，§4.6） */
export type InterruptKind = 'confirm' | 'choice' | 'input';

/** 统一中断请求（core executePlan 发出，等待用户响应，§4.6.2） */
export interface InterruptRequest {
  kind: InterruptKind;
  /** 全局唯一中断 id（回传锚点） */
  interruptId: string;
  /** 锚定任务步骤（V3 树节点渲染） */
  stepId?: string;
  planId?: string;
  /** 给用户看的提问/说明 */
  title: string;
  message?: string;
  /** choice 选项 */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（场景 C） */
  allowCustom?: boolean;
  /** 凭证/密钥输入（不落明纹、前端掩码） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** confirm 风险等级 */
  riskLevel?: 'safe' | 'risky' | 'dangerous';
}

/** 用户对一次中断的响应（回传 core，触发记忆回流重推理，§4.6.2） */
export type InterruptResponse =
  | { kind: 'confirm'; approved: boolean; reason?: string; /** 用户勾选「记住此授权」（§4.8.2 信任渐进，仅非危险级生效） */ remember?: boolean }
  | { kind: 'choice'; optionId: string }
  | { kind: 'input'; text: string };

/** 执行监督策略（§4.8）：控制「每步/仅危险/逐操作」的中断粒度 */
export type Supervision = 'step' | 'risky-only' | 'full';

/** 单一权威「计划步骤」类型（根治 steps 路径 as any，§4.1.1） */
export interface TaskPlanStep {
  id: string;
  index: number;
  title: string;
  description: string;
  expectedOutcome?: string;
  safety: 'safe' | 'risky' | 'dangerous';
  complexity: 'simple' | 'moderate' | 'complex';
  dependencies: string[];
  status?: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  /** 嵌套元数据（P1-2）：供前端按 depth/path 递归渲染折叠面板 */
  parentStepId?: string | null;
  depth: number;
  path: string;
  /** 该步规划/执行推理（G1/G2），可选 */
  thinking?: string;
}

/** 结构化任务总结（G4，§4.1.3）：由 Web task_done 分支组装，向后兼容旧端（string） */
export interface TaskSummary {
  overview: string;
  stats: { total: number; done: number; failed: number; skipped: number };
  sections: { severity: 'critical' | 'major' | 'minor' | 'ok'; title: string; detail: string }[];
}

/** @deprecated 历史别名，请改用 TaskPlanStep（字段为其超集） */
export type TaskStepEvent = TaskPlanStep;

export interface IAgentLoop {
  run(userMessage: string | ContentBlock[]): AsyncIterable<AgentEvent>;
  executePlan?(userMessage: string, plan: ExecutionPlan): AsyncIterable<AgentEvent>;
  getState(): AgentState;
}

export interface ExecutionPlan {
  id: string;
  steps: PlanStep[];
  totalComplexity?: number;
  estimatedDuration?: string;
}

export interface PlanStep {
  id: string;
  index: number;
  description: string;
  expectedOutcome: string;
  safety: 'safe' | 'risky' | 'dangerous';
  complexity: 'simple' | 'moderate' | 'complex';
  dependencies: string[];
  status?: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  /** 上级步骤 ID（NULL=一级 Step）；支持任意深度嵌套 */
  parentStepId?: string;
  /** 层级深度：0=一级, 1=二级（子步骤）… */
  depth?: number;
  /** 编号路径：'1' / '1.1' / '1.1.1' */
  path?: string;
  /** 运行期组装的嵌套子步骤（不持久化） */
  children?: PlanStep[];
}

export interface TaskStepRecord {
  id: string;
  title: string;
  description: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  safety: 'safe' | 'risky' | 'dangerous';
  complexity: 'simple' | 'moderate' | 'complex';
  dependencies: string[];
  toolCalls: ToolCallRecord[];
  resultSummary: string;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ToolCallRecord {
  id: string;
  toolName: string;
  request: Record<string, unknown>;
  response: ToolResult;
  status: 'success' | 'error' | 'timeout';
  durationMs: number;
  timestamp: string;
}

// ============================================================
// Context Management - 上下文管理层 (分层记忆)
// ============================================================

export interface KeyFact {
  id: string;
  category: 'decision' | 'requirement' | 'constraint' | 'finding';
  content: string;
  turnId: number;
  timestamp: number;
}

export interface ConversationThread {
  id: string;
  name: string;
  summary: string;
  parentThreadId?: string;
  turnIds: number[];
  keyFacts: KeyFact[];
  status: 'active' | 'archived';
  createdAt: number;
  updatedAt: number;
}

// ============================================================
// Task Execution - 任务规划与执行层
// ============================================================

export interface ExecutionConfig {
  mode: 'direct' | 'plan';
  autoConfirm: {
    safeOperations: boolean;
    destructiveOperations: boolean;
    complexityThreshold: number;
  };
  interrupt: {
    enabled: boolean;
    atAnyStep: boolean;
  };
  evaluate: {
    autoSuggest: boolean;
    maxIterations: number;
  };
}

export interface TaskIntent {
  goal: string;
  scope: {
    files: string[];
    operations: string[];
    riskLevel: 'low' | 'medium' | 'high';
  };
  /** 复杂度分级（simple=单步可直接；moderate=几步；complex=多步需规划） */
  complexity?: 'simple' | 'moderate' | 'complex';
  /** 是否需要先拆成多步计划再执行（简单任务为 false，直接执行不建 plan） */
  requiresPlan?: boolean;
  constraints: string[];
  missingInfo: string[];
}

export interface TaskStep {
  id: string;
  index: number;
  description: string;
  safety: { level: 'safe' | 'caution' | 'danger'; reason?: string };
  complexity: number;
  dependencies: number[];
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped' | 'paused';
  requiresConfirm: boolean;
  /** 上级步骤 ID（NULL=一级 Step）；支持任意深度嵌套 */
  parentStepId?: string;
  /** 层级深度：0=一级, 1=二级（子步骤）… */
  depth?: number;
  /** 编号路径：'1' / '1.1' / '1.1.1'，便于 UI 缩进与回放 */
  path?: string;
  /** 运行期组装的嵌套子步骤（不持久化，由读取侧按 parentStepId 组装） */
  children?: TaskStep[];
}

export interface TaskPlan {
  id: string;
  steps: TaskStep[];
  totalComplexity: number;
  estimatedDuration: string;
  /** 规划推理（G1 深度思考）：Provider 吐出的 reasoning_content 或轻量调用产出，供 thinking(plan) 事件与 user_profile 嵌入 */
  reasoning?: string;
}

export interface ExecutionResult {
  planId: string;
  steps: TaskStep[];
  summary: { succeeded: number; failed: number; skipped: number; totalTime: number };
  goalAchieved: boolean;
  suggestion?: string;
}

// ============================================================
// Context Manager
// ============================================================

export interface ProjectInfo {
  type: 'node' | 'java' | 'python' | 'go' | 'rust' | 'unknown';
  name: string;
  rootPath: string;
  configFiles: string[];
  structSummary: string;
}

export interface FileContext {
  path: string;
  content: string;
  relevance: number; // 0-1
  tokens: number;
}

export interface ContextManager {
  /** 检测项目信息 */
  detectProject(): Promise<ProjectInfo>;

  /** 搜索相关文件 */
  findRelevantFiles(query: string, maxTokens: number): Promise<FileContext[]>;

  /** 构建发送给 LLM 的消息列表 */
  buildMessages(userInput: string): Promise<Message[]>;
}

// ============================================================
// Session & Config
// ============================================================

export interface Conversation {
  id: string;
  title: string;
  projectPath: string;
  model: string;
  messages: Message[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionManager {
  createConversation(projectPath: string, model: string): Conversation;
  getConversation(id: string): Conversation | null;
  listConversations(projectPath?: string): Conversation[];
  addMessage(conversationId: string, message: Message): void;
  deleteConversation(id: string): void;
}

export interface AppConfig {
  llm: {
    provider: 'openai' | 'anthropic' | 'deepseek' | 'qwen';
    apiKey: string;
    baseURL: string;
    model: string;
    maxTokens: number;
  };
  workspace: {
    allowedPaths: string[];
    excludePatterns: string[];
  };
  agent: {
    maxTurns: number;
    toolTimeout: number;
  };
  security: {
    blockedCommands: string[];
    requireApproval: RiskLevel[];
  };
}

export interface ConfigManager {
  load(): AppConfig;
  save(config: Partial<AppConfig>): void;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export { AppConfig as Config };

// ---- 子模块导出 ----

export { OpenAICompatibleProvider, LLM_PROVIDERS } from './llm/openai-compatible-provider';
export type { LLMProviderName } from './llm/openai-compatible-provider';
export { AnthropicProvider } from './llm/anthropic-provider';
export { createProvider, createProviderFromEnv, listProviders } from './llm/providers';
export { DEFAULT_CONFIG } from './config/default-config';
export { buildSystemPrompt, isChineseNativeModel } from './prompts/system-prompt';
export { buildPlanPrompt, buildModifyPlanPrompt, buildEvaluatePrompt } from './prompts/planning-prompt';
export { buildPreferenceExtractPrompt } from './prompts/agent-prompt';
export { buildImageDescribePrompt, IMAGE_DESCRIPTION_FALLBACK } from './prompts/image-prompt';
export { ConfigPersistence, configStore } from './config/config-persistence';
export { ProjectContextManager, type AitoolrcConfig } from './context/project-context';
export { ToolRegistry } from './tools/tool-registry';
export { createFileTools } from './tools/file-tools';
export { bashTool } from './tools/bash-tool';
export { createSearchTools } from './tools/search-tools';
export { createGitTools } from './tools/git-tools';
export { createWebTools } from './tools/web-tools';
export { createProcessTools, createProjectTools } from './tools/project-tools';
export { createGitExtendedTools } from './tools/git-extended-tools';
export { createTaskTools } from './tools/task-tools';
export { createEnvCheckTool, previewTool } from './tools/utility-tools';
export { createCodeGenTools } from './tools/code-gen-tools';
export { createBrowserTools } from './tools/browser-tools';
export { createImageTools } from './tools/image-tools';
export { AgentLoop } from './agent/agent-loop';
export type { AgentLoopConfig } from './agent/agent-loop';
export { MainAgent, mainAgent } from './agent/main-agent';
// ---- Agent 注册表（§3.1，按目录取 agent，替代散落的 new AgentLoop）----
export { SingleAgentRegistry } from './agent/agent-registry';
export type { AgentRegistry, AgentSpec } from './agent/agent-registry';
// ---- 目录级用户画像约定（§3.2/3.3/3.4，B 预留，类型 + 纯函数 + 契约）----
export { resolveDirectoryProfilePath, emptyDirectoryProfile, syncDirectoryProfileToMainAgent } from './agent/directory-profile';
export type { DirectoryProfile, DirectoryProfileRole } from './agent/directory-profile';
export { getSessionManager, normalizeProjectPath } from './session/session-manager';
export type { SessionMeta } from './session/session-manager';
export { encryptApiKey, decryptApiKey, logOperation, readOperationLog } from './security/security-manager';
export type { OperationLogEntry } from './security/security-manager';
export { McpManager } from './mcp/mcp-manager';
export { McpClient } from './mcp/mcp-client';
export type { McpServerConfig } from './mcp/mcp-types';
export { RagService } from './rag/rag-service';
export type { RagConfig, IndexOptions, SearchOptions, SearchResult, IndexStats, ConversationTurn, MemorySearchResult } from './rag/rag-service';
export { createRagTool, createRagIndexTool } from './tools/rag-tool';
export { type EmbeddingProvider, OpenAIEmbeddingProvider } from './rag/embedding-provider';

// ---- 上下文管理层导出 ----
export { TopicDetector } from './context/topic-detector';
export { MemoryRetriever } from './context/memory-retriever';
export { ThreadManager } from './context/thread-manager';
export { ContextComposer } from './context/context-composer';
export type { ContextComposerConfig } from './context/context-composer';
export { PostProcessor } from './context/post-processor';

// ---- 任务规划层导出 ----
export { IntentAnalyzer } from './planning/intent-analyzer';
export { TaskPlanner } from './planning/task-planner';
export { AutoConfirmGate } from './planning/auto-confirm-gate';
export { Evaluator } from './planning/evaluator';

// ---- 插件系统导出 ----
export { PluginManager, pluginManager } from './plugin/plugin-manager';
export type { Plugin, PluginManifest, PluginRegistration, AgentContext as PluginAgentContext } from './plugin/types';

// ---- AST 解析器导出 ----
export { AstParser, astParser } from './context/ast-parser';
export type { SyntaxNode, ParseResult } from './context/ast-parser';

// ---- Inline Diff 工具（§6.10，零依赖 Myers 算法）----
export { unifiedDiff, diffToUnifiedText, applyAcceptedLines } from './utils/diff';
export type { DiffResult, DiffHunk, DiffLine } from './utils/diff';
