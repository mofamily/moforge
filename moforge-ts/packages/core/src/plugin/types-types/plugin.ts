/**
 * Plugin 类型。
 *
 * 由 code-style-ts 从 `types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */
import type { Tool, LLMProvider } from "../../types";

import type { AgentContext } from "./agent-context";
import type { PluginManifest } from "./plugin-manifest";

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

