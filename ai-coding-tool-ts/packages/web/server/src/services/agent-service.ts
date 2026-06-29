import { EventEmitter } from "events";
import type { WSMessage } from "../types/index.js";

let AgentLoop: any = null;
let createProviderFn: any = null;
let ToolRegistry: any = null;

async function loadCore() {
  if (AgentLoop) return;
  const core = await import("@ai-tool/core");
  AgentLoop = core.AgentLoop;
  createProviderFn = core.createProvider;
  ToolRegistry = core.ToolRegistry;
}

export interface StoredMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  toolResults?: { name: string; result: { success: boolean; output?: string; error?: string } }[];
  timestamp: number;
}

function makeConfigKey(config: {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
}): string {
  return `${config.providerId}|${config.model}|${config.baseURL}`;
}

export class AgentService extends EventEmitter {
  private activeAgents = new Map<string, any>();
  private providerCache = new Map<string, any>();
  private messageStore = new Map<string, StoredMessage[]>();
  private sessionAgents = new Map<string, any>();
  private sessionConfigKeys = new Map<string, string>();

  getMessages(sessionId: string): StoredMessage[] {
    return this.messageStore.get(sessionId) || [];
  }

  private addMessage(sessionId: string, msg: StoredMessage) {
    const msgs = this.messageStore.get(sessionId) || [];
    msgs.push(msg);
    this.messageStore.set(sessionId, msgs);
  }

  async initialize() {
    await loadCore();
  }

  clearSession(sessionId: string) {
    this.sessionAgents.delete(sessionId);
    this.sessionConfigKeys.delete(sessionId);
    this.messageStore.delete(sessionId);
  }

  async runAgent(
    sessionId: string,
    message: string,
    config: {
      providerId: string;
      apiKey: string;
      model: string;
      baseURL: string;
      maxTurns: number;
      toolTimeout: number;
    }
  ): Promise<void> {
    await loadCore();

    const configKey = makeConfigKey(config);
    const cachedKey = this.sessionConfigKeys.get(sessionId);
    let agent = this.sessionAgents.get(sessionId);

    // 配置变更时需要重建 agent（保留历史消息）
    if (agent && cachedKey !== configKey) {
      agent = null;
      this.sessionAgents.delete(sessionId);
    }

    if (!agent) {
      const cacheKey = `${config.providerId}-${config.model}`;
      let provider = this.providerCache.get(cacheKey);
      if (!provider) {
        provider = createProviderFn(
          config.providerId,
          config.apiKey || "placeholder",
          config.model,
          config.baseURL
        );
        this.providerCache.set(cacheKey, provider);
      }

      const registry = new ToolRegistry();

      agent = new AgentLoop({
        provider,
        toolRegistry: registry,
        model: config.model,
        maxTurns: config.maxTurns || 30,
        toolTimeout: config.toolTimeout || 120,
      });

      this.sessionAgents.set(sessionId, agent);
      this.sessionConfigKeys.set(sessionId, configKey);
    }

    this.activeAgents.set(sessionId, agent);

    this.addMessage(sessionId, {
      id: crypto.randomUUID(),
      role: "user",
      content: message,
      timestamp: Date.now(),
    });

    const assistantId = crypto.randomUUID();
    const assistantMsg: StoredMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: Date.now(),
    };
    this.addMessage(sessionId, assistantMsg);

    try {
      for await (const event of agent.run(message)) {
        const wsMsg: WSMessage = {
          type: event.type as WSMessage["type"],
          content: (event as any).content,
          toolName: (event as any).toolName,
          result: (event as any).result,
          message: (event as any).message,
        };

        if (event.type === "text") {
          assistantMsg.content += (event as any).content || "";
        } else if (event.type === "tool_start") {
          this.addMessage(sessionId, {
            id: crypto.randomUUID(),
            role: "tool",
            content: `Tool: ${(event as any).toolName || ""}`,
            timestamp: Date.now(),
          });
        } else if (event.type === "tool_end") {
          if (!assistantMsg.toolResults) assistantMsg.toolResults = [];
          assistantMsg.toolResults.push({
            name: (event as any).toolName || "",
            result: { success: true, output: JSON.stringify((event as any).result) },
          });
        }

        this.emit("agentEvent", sessionId, wsMsg);
      }
    } finally {
      this.activeAgents.delete(sessionId);
      // 不再删除 sessionAgents 中的 agent，保留给后续消息复用
    }
  }

  cancelAgent(sessionId: string) {
    const agent = this.activeAgents.get(sessionId);
    if (agent) {
      agent.cancel?.();
      this.activeAgents.delete(sessionId);
    }
  }
}

export const agentService = new AgentService();
