/**
 * 墨坊 MoForge - Core Engine
 *
 * 包统一出口：共享类型见 ./types，各子模块按域导出。
 * Phase 1: LLM Provider   → 简单对话
 * Phase 2: Tool Registry   → Agent 工具调用
 * Phase 3: Context Manager → 项目上下文
 * Phase 4: Desktop IPC     → 桌面应用通信
 */

// ---- 共享类型（原本内联于此文件，已拆分至 src/types/ 按主题维护）----
export * from "./types";

// ---- 子模块导出 ----

export { OpenAICompatibleProvider, LLM_PROVIDERS } from "./llm/openai-compatible-provider";
export type { LLMProviderName } from "./llm/openai-compatible-provider";
export { AnthropicProvider } from "./llm/anthropic-provider";
export { createProvider, createProviderFromEnv, listProviders } from "./llm/providers";
export { DEFAULT_CONFIG } from "./config/default-config";
export { buildSystemPrompt, isChineseNativeModel } from "./prompts/system-prompt";
export {
  buildPlanPrompt,
  buildModifyPlanPrompt,
  buildEvaluatePrompt,
} from "./prompts/planning-prompt";
export { buildPreferenceExtractPrompt } from "./prompts/agent-prompt";
export { buildImageDescribePrompt, IMAGE_DESCRIPTION_FALLBACK } from "./prompts/image-prompt";
export { ConfigPersistence, configStore } from "./config/config-persistence";
export { DATA_DIR, DATA_DIR_NAME, dataPath, resolveDataDir } from "./config/data-dir";
export {
  type DataDirBootstrap,
  type DataDirMode,
  type LegacyDataDirInfo,
  discoverLegacyDataDirs,
  hasData as hasDataDir,
  normalizeBootstrap,
  readBootstrap,
  resolveEffectiveDataDir,
  resolveLegacyHomeDir,
  writeBootstrap,
} from "./config/data-dir-config";
export { brandEnv } from "./config/env";
export { ProjectContextManager, type MofangrcConfig } from "./context/project-context";
export { ToolRegistry } from "./tools/tool-registry";
export { createFileTools } from "./tools/file-tools";
export { bashTool } from "./tools/bash-tool";
export { createSearchTools } from "./tools/search-tools";
export { createGitTools } from "./tools/git-tools";
export { createWebTools } from "./tools/web-tools";
export { anysearchTool } from "./tools/anysearch-tool";
export { createProcessTools, createProjectTools } from "./tools/project-tools";
export { createGitExtendedTools } from "./tools/git-extended-tools";
export { createTaskTools } from "./tools/task-tools";
// #33：用户交互（让 Agent 执行中主动向用户提问，choice/input 中断）
export { createAskUserTools } from "./tools/ask-user-tool";
export { createEnvCheckTool, previewTool } from "./tools/utility-tools";
export { createCodeGenTools } from "./tools/code-gen-tools";
export { createBrowserTools } from "./tools/browser-tools";
export { createImageTools } from "./tools/image-tools";
export { createPreferenceTool } from "./tools/preference-tool";
export { createHistoryTool } from "./tools/history-tool";
export { AgentLoop } from "./agent/agent-loop";
export type { AgentLoopConfig } from "./agent/agent-loop";
// ---- 权限裁决策略（§4.8）：四档预设 + supervision + 硬底线的唯一判定入口 ----
export {
  resolveToolGate,
  presetToAutoConfirm,
  normalizePermissionPreset,
  normalizeSupervision,
  DEFAULT_PERMISSION_PRESET,
  DEFAULT_SUPERVISION,
} from "./agent/permission-policy";
export type { ToolGateDecision, ToolRiskClass } from "./agent/permission-policy";
export { MainAgent, mainAgent } from "./agent/main-agent";
// ---- Agent 注册表（§3.1，按目录取 agent，替代散落的 new AgentLoop）----
export { SingleAgentRegistry } from "./agent/agent-registry";
export type { AgentRegistry, AgentSpec } from "./agent/agent-registry";
// ---- 目录级用户画像（§3.2/3.3/3.4；#193 起真实落盘并在会话首轮注入 system prompt）----
export {
  resolveDirectoryProfilePath,
  emptyDirectoryProfile,
  loadDirectoryProfile,
  recordDirectoryRound,
  renderDirectoryProfileForPrompt,
  syncDirectoryProfileToMainAgent,
} from "./agent/directory-profile";
export type {
  DirectoryProfile,
  DirectoryProfileRole,
  DirectoryRoundFacts,
} from "./agent/directory-profile";
export { getSessionManager, normalizeProjectPath } from "./session/session-manager";
export type { SessionMeta, OfficialModelMetaInput, ModelMetaRow, NotificationRow, NotificationLevel } from "./session/session-manager";
export {
  encryptApiKey,
  decryptApiKey,
  logOperation,
  readOperationLog,
} from "./security/security-manager";
export type { OperationLogEntry } from "./security/security-manager";
// #232 审核修正：CLI 的 `/attach` 需要复用同一套凭据围栏（此前它绕过了这层保护，
// 能把 .env / ~/.ssh 里的密钥原文拼进 user message 发往云端模型）。
export { checkProtectedPath, findProtectedPath } from "./security/protected-path";
export { McpManager } from "./mcp/mcp-manager";
export { McpClient } from "./mcp/mcp-client";
export type { McpServerConfig } from "./mcp/mcp-types";
export { RagService } from "./rag/rag-service";
export type {
  RagConfig,
  IndexOptions,
  SearchOptions,
  SearchResult,
  IndexStats,
  ConversationTurn,
  MemorySearchResult,
} from "./rag/rag-types";
export { createRagTool, createRagIndexTool } from "./tools/rag-tool";
export { type EmbeddingProvider, OpenAIEmbeddingProvider, OllamaEmbeddingProvider } from "./rag/embedding-provider";

// ---- 上下文管理层导出 ----
export { TopicDetector } from "./context/topic-detector";
export { MemoryRetriever } from "./context/memory-retriever";
export { ThreadManager } from "./context/thread-manager";
export { ContextComposer } from "./context/context-composer";
export type { ContextComposerConfig } from "./context/context-composer";
export { PostProcessor } from "./context/post-processor";

// ---- 任务规划层导出 ----
export { IntentAnalyzer } from "./planning/intent-analyzer";
export { TaskPlanner } from "./planning/task-planner";
export { AutoConfirmGate } from "./planning/auto-confirm-gate";
export { Evaluator } from "./planning/evaluator";

// ---- 插件系统导出 ----
export { PluginManager, pluginManager } from "./plugin/plugin-manager";
export type {
  Plugin,
  PluginManifest,
  PluginRegistration,
  AgentContext as PluginAgentContext,
} from "./plugin/types";

// ---- AST 解析器导出 ----
export { AstParser, astParser } from "./context/ast-parser";
export type { SyntaxNode, ParseResult } from "./context/ast-parser";

// ---- Inline Diff 工具（§6.10，零依赖 Myers 算法）----
export { unifiedDiff, diffToUnifiedText, applyAcceptedLines } from "./utils/diff";
export type { DiffResult, DiffHunk, DiffLine } from "./utils/diff";
// ---- 技能注册表（#231/P07，CLI / Web / 桌面端共用）----
export { listSkills, getSkill, renderSkillPrompt } from "./skills/skill-registry";
export type { SkillEntry } from "./skills/skill-registry";

// ---- 自主运行（autonomy，docs/design/autonomy/；非侵入新增模块的公开出口，仅增量导出）----
export { startAutonomy, autonomyDbExists, computeNextWake, AutonomyStore } from "./runtime/autonomy/index";
export type { AutonomyHandle, AutonomyDeps, AutonomyLogger, GoalRecord } from "./runtime/autonomy/index";
export { AUTONOMY_SESSION_ID, LOG_SCOPE, TICK_TOOL_WHITELIST } from "./runtime/autonomy/constants";
