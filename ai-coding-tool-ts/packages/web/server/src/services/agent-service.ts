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

export class AgentService extends EventEmitter {
  private activeAgents = new Map<string, any>();
  private providerCache = new Map<string, any>();

  async initialize() {
    await loadCore();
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

    const agent = new AgentLoop({
      provider,
      toolRegistry: registry,
      model: config.model,
      maxTurns: config.maxTurns || 30,
      toolTimeout: config.toolTimeout || 120,
    });

    this.activeAgents.set(sessionId, agent);

    try {
      for await (const event of agent.run(message)) {
        const wsMsg: WSMessage = {
          type: event.type as WSMessage["type"],
          content: (event as any).content,
          toolName: (event as any).toolName,
          result: (event as any).result,
          message: (event as any).message,
        };
        this.emit("agentEvent", sessionId, wsMsg);
      }
    } finally {
      this.activeAgents.delete(sessionId);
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
