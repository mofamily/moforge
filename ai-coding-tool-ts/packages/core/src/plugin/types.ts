/**
 * 插件系统 — 可扩展的工具和 Provider 插件架构
 *
 * 插件可以:
 * - 注册自定义工具 (registerTools)
 * - 注册自定义 Provider (registerProviders)
 * - 注册上下文处理器 (registerContextProcessors)
 * - 钩子到 Agent 生命周期 (onAgentStart / onAgentEnd)
 */
import type { Tool } from "../index";
import type { LLMProvider } from "../index";
import type { Message } from "../index";

export interface PluginManifest {
  /** 插件唯一名称 */
  name: string;
  /** 语义化版本号 */
  version: string;
  /** 插件描述 */
  description: string;
  /** 作者（可选） */
  author?: string;
  /** 入口文件相对路径 */
  main: string;
}

export interface AgentContext {
  /** 当前会话 ID */
  sessionId: string;
  /** 工作区根目录 */
  workspacePath: string;
  /** 当前对话消息列表 */
  messages: Message[];
}

export interface Plugin {
  /** 插件清单（name/version/description/main），加载时校验 */
  manifest: PluginManifest;

  /** 注册自定义工具（可选） */
  registerTools?(): Tool[];
  /** 注册自定义 LLM Provider（可选） */
  registerProviders?(): Array<{ name: string; createProvider(): LLMProvider }>;
  /** 注册上下文处理器（可选） */
  registerContextProcessors?(): Array<{
    name: string;
    process(context: AgentContext): Promise<AgentContext>;
  }>;

  /** Agent 启动钩子（可选） */
  onAgentStart?(context: AgentContext): Promise<void>;
  /** Agent 结束钩子（可选） */
  onAgentEnd?(context: AgentContext): Promise<void>;
}

export interface PluginRegistration {
  /** 插件 id（manifest.name@manifest.version） */
  id: string;
  /** 插件实例 */
  plugin: Plugin;
  /** 是否启用（禁用后跳过其贡献） */
  enabled: boolean;
  /** 加载时间 */
  loadedAt: Date;
}
