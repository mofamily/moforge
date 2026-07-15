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
}

export interface ChatChunk {
  content: string;
  /** 当前 chunk 中的工具调用片段（跨 chunk 聚合后的完整状态） */
  toolCalls?: ToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length' | null;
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
  workspacePath: string;
  sessionId: string;
  requestApproval: (message: string) => Promise<boolean>;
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
  status: 'idle' | 'thinking' | 'acting' | 'done' | 'error';
}

export type AgentEvent =
  | { type: 'text'; content: string }
  | { type: 'tool_start'; toolCallId: string; toolName: string; params: Record<string, unknown>; riskLevel: RiskLevel; requiresApproval: boolean }
  | { type: 'tool_end'; toolCallId: string; toolName: string; result: ToolResult }
  | { type: 'tool_approval_request'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done' }
  | { type: 'context_info'; metadata: { topicsReferenced: string[]; turnsRetrieved: number[]; tokenBreakdown: Record<string, number> } }
  // Task plan events
  | { type: 'task_plan'; planId: string; steps: TaskStepEvent[] }
  | { type: 'task_plan_confirm'; planId: string; stepsCount: number }
  | { type: 'task_step'; planId: string; stepId: string; stepIndex: number; status: 'running' | 'completed' | 'failed' | 'skipped'; detail?: string; result?: string }
  | { type: 'task_pause'; planId: string; stepId: string; reason: string; message: string }
  | { type: 'task_done'; planId: string; status?: string; summary?: string }
  /** 计划动态调整/再拆分：执行中发现需重排步骤时下发（前端合并刷新任务面板） */
  | { type: 'plan_resplit'; planId: string; steps: TaskStepEvent[]; reason?: string };

export interface TaskStepEvent {
  id: string;
  index: number;
  title: string;
  description: string;
  safety: 'safe' | 'risky' | 'dangerous';
  complexity: 'simple' | 'moderate' | 'complex';
  dependencies: string[];
}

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
export { buildSystemPrompt, isChineseNativeModel, DEFAULT_CONFIG } from './config/default-config';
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
export { AgentLoop } from './agent/agent-loop';
export type { AgentLoopConfig } from './agent/agent-loop';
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
