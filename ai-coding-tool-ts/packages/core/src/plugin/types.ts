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
  name: string;
  version: string;
  description: string;
  author?: string;
  main: string;
}

export interface AgentContext {
  sessionId: string;
  workspacePath: string;
  messages: Message[];
}

export interface Plugin {
  manifest: PluginManifest;

  registerTools?(): Tool[];
  registerProviders?(): Array<{ name: string; createProvider(): LLMProvider }>;
  registerContextProcessors?(): Array<{
    name: string;
    process(context: AgentContext): Promise<AgentContext>;
  }>;

  onAgentStart?(context: AgentContext): Promise<void>;
  onAgentEnd?(context: AgentContext): Promise<void>;
}

export interface PluginRegistration {
  id: string;
  plugin: Plugin;
  enabled: boolean;
  loadedAt: Date;
}
