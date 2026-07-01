import { EventEmitter } from "events";
import type { WSMessage } from "../types/index.js";

let AgentLoop: any = null;
let createProviderFn: any = null;
let ToolRegistry: any = null;
let ContextComposer: any = null;
let MemoryRetriever: any = null;
let ThreadManager: any = null;
let TopicDetector: any = null;
let PostProcessor: any = null;
let IntentAnalyzer: any = null;
let TaskPlanner: any = null;
let RagService: any = null;
let OpenAIEmbeddingProvider: any = null;
let configStore: any = null;
let LLM_PROVIDERS: any = null;
let getSessionManagerFn: any = null;
let bashTool: any = null;

async function loadCore() {
  if (AgentLoop) return;
  const core = await import("@ai-tool/core");
  AgentLoop = core.AgentLoop;
  createProviderFn = core.createProvider;
  ToolRegistry = core.ToolRegistry;
  RagService = core.RagService;
  OpenAIEmbeddingProvider = core.OpenAIEmbeddingProvider;
  configStore = core.configStore;
  LLM_PROVIDERS = core.LLM_PROVIDERS;
  getSessionManagerFn = core.getSessionManager;
  bashTool = core.bashTool;
  ContextComposer = (core as any).ContextComposer;
  MemoryRetriever = (core as any).MemoryRetriever;
  ThreadManager = (core as any).ThreadManager;
  TopicDetector = (core as any).TopicDetector;
  PostProcessor = (core as any).PostProcessor;
  IntentAnalyzer = (core as any).IntentAnalyzer;
  TaskPlanner = (core as any).TaskPlanner;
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
  private sessionAgents = new Map<string, any>();
  private sessionConfigKeys = new Map<string, string>();
  private threadManagers = new Map<string, any>();
  private contextComposers = new Map<string, any>();
  private ragService: any = null;
  private embeddingProvider: any = null;
  private initialized_ = false;
  private pendingConfirmations = new Map<string, { resolve: (approved: boolean) => void; sessionId: string }>();
  private sessionManager: any = null;

  private getSessionMgr(): any {
    if (!this.sessionManager && getSessionManagerFn) {
      this.sessionManager = getSessionManagerFn();
    }
    return this.sessionManager;
  }

  getMessages(sessionId: string): StoredMessage[] {
    const mgr = this.getSessionMgr();
    if (mgr) {
      return mgr.loadSession(sessionId);
    }
    return [];
  }

  private addMessage(sessionId: string, msg: StoredMessage) {
    const mgr = this.getSessionMgr();
    if (mgr) {
      const existing = mgr.getSessionMeta(sessionId);
      const messages = [...mgr.loadSession(sessionId), msg];
      mgr.saveSession(
        sessionId,
        existing?.name || msg.id,
        messages,
        existing?.projectPath || "",
        existing?.model || "",
      );
    }
  }

  async initialize(workspacePath?: string) {
    if (this.initialized_) return;
    await loadCore();
    if (RagService && OpenAIEmbeddingProvider) {
      try {
        let embBaseURL = "https://api.deepseek.com/v1";
        let embApiKey = "";
        let embProviderName = "";
        if (configStore) {
          try {
            const cfg = await configStore.load();
            if (cfg?.providers && cfg?.activeProvider) {
              const activeProvider = cfg.providers.find((p: any) => p.id === cfg.activeProvider) || cfg.providers[0];
              if (activeProvider) {
                embBaseURL = activeProvider.baseURL || embBaseURL;
                embApiKey = activeProvider.apiKey || "";
                embProviderName = cfg.activeProvider;
              }
            }
          } catch { /* use defaults */ }
        }
        this.embeddingProvider = new OpenAIEmbeddingProvider(
          embBaseURL,
          embApiKey,
          undefined,
          embProviderName,
        );
        this.ragService = new RagService({
          workspacePath: workspacePath || "/workspace",
          embeddingProvider: this.embeddingProvider,
        });
        await this.ragService.initialize();
      } catch { /* RAG init failure is non-fatal */ }
    }
    this.initialized_ = true;
  }

  clearSession(sessionId: string) {
    this.sessionAgents.delete(sessionId);
    this.sessionConfigKeys.delete(sessionId);
    this.threadManagers.delete(sessionId);
    this.contextComposers.delete(sessionId);
    for (const [confirmId, entry] of this.pendingConfirmations) {
      if (entry.sessionId === sessionId) {
        entry.resolve(false);
        this.pendingConfirmations.delete(confirmId);
      }
    }
    const mgr = this.getSessionMgr();
    if (mgr) {
      mgr.deleteSession(sessionId);
    }
  }

  confirmApproval(confirmId: string, approved: boolean): void {
    const entry = this.pendingConfirmations.get(confirmId);
    if (entry) {
      this.pendingConfirmations.delete(confirmId);
      entry.resolve(approved);
    }
  }

  private async getOrCreateContextComposer(sessionId: string, provider: any): Promise<any> {
    if (this.contextComposers.has(sessionId)) {
      return this.contextComposers.get(sessionId);
    }

    if (!this.ragService || !ThreadManager || !MemoryRetriever || !ContextComposer) {
      return null;
    }

    let threadMgr = this.threadManagers.get(sessionId);
    if (!threadMgr) {
      threadMgr = new ThreadManager();
      this.threadManagers.set(sessionId, threadMgr);
    }

    const memoryRet = new MemoryRetriever(this.ragService);

    const composer = new ContextComposer(memoryRet, threadMgr, provider);
    this.contextComposers.set(sessionId, composer);

    return composer;
  }

  private async getOrCreatePostProcessor(sessionId: string): Promise<any> {
    if (!this.ragService || !ThreadManager || !PostProcessor) return null;

    let threadMgr = this.threadManagers.get(sessionId);
    if (!threadMgr) {
      threadMgr = new ThreadManager();
      this.threadManagers.set(sessionId, threadMgr);
    }

    return new PostProcessor(this.ragService, threadMgr);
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
      projectPath?: string;
    }
  ): Promise<void> {
    await loadCore();

    const projectPath = config.projectPath || "/workspace";

    const configKey = makeConfigKey(config);
    const cachedKey = this.sessionConfigKeys.get(sessionId);
    let agent = this.sessionAgents.get(sessionId);

    if (agent && cachedKey !== configKey) {
      agent = null;
      this.sessionAgents.delete(sessionId);
      this.contextComposers.delete(sessionId);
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

      // 注册基础工具
      const { createFileTools, createSearchTools, createGitTools, createWebTools } = await import("@ai-tool/core");
      const { createProcessTools, createProjectTools } = await import("@ai-tool/core");
      const { createGitExtendedTools } = await import("@ai-tool/core");
      const { createTaskTools } = await import("@ai-tool/core");
      const { createEnvCheckTool, previewTool } = await import("@ai-tool/core");
      const { createCodeGenTools } = await import("@ai-tool/core");
      registry.registerAll(createFileTools());
      registry.registerAll(createSearchTools());
      registry.registerAll(createGitTools());
      registry.registerAll(createWebTools());
      registry.registerAll(createProcessTools());
      registry.registerAll(createProjectTools());
      registry.registerAll(createGitExtendedTools());
      registry.registerAll(createTaskTools());
      registry.registerAll(createEnvCheckTool());
      registry.register(previewTool);
      registry.registerAll(createCodeGenTools());
      if (bashTool) {
        registry.register(bashTool);
      }
      const composer = await this.getOrCreateContextComposer(sessionId, provider);
      const postProcessor = await this.getOrCreatePostProcessor(sessionId);

      const approvalFn = (confirmMessage: string): Promise<boolean> => {
        return new Promise((resolve) => {
          const confirmId = crypto.randomUUID();
          this.pendingConfirmations.set(confirmId, { resolve, sessionId });

          // 从确认消息中提取工具名，格式: "即将执行 <toolName>，参数: ..."
          const toolMatch = confirmMessage.match(/即将执行\s+(\S+)[，,]/);
          const toolName = toolMatch ? toolMatch[1] : '';
          // 根据工具名推断风险等级
          const toolObj = registry.get(toolName);
          const riskLevel = toolObj?.riskLevel || 'moderate';

          this.emit("agentEvent", sessionId, {
            type: "confirm_required",
            confirmId,
            message: confirmMessage,
            toolName,
            riskLevel,
          } as any);
        });
      };

      agent = new AgentLoop({
        provider,
        toolRegistry: registry,
        model: config.model,
        maxTurns: config.maxTurns || 30,
        toolTimeout: config.toolTimeout || 120,
        workspacePath: projectPath,
        requestApproval: approvalFn,
        contextComposer: composer,
        postProcessor,
        sessionId,
      });

      this.sessionAgents.set(sessionId, agent);
      this.sessionConfigKeys.set(sessionId, configKey);
    }

    this.activeAgents.set(sessionId, agent);

    const cacheKey = `${config.providerId}-${config.model}`;
    const provider = this.providerCache.get(cacheKey);

    let taskSteps: { id: string; title: string; status: string }[] = [];
    if (IntentAnalyzer && TaskPlanner && provider) {
      try {
        const analyzer = new IntentAnalyzer(provider);
        const intent = await analyzer.analyze(message);
        const planner = new TaskPlanner(provider);
        const plan = await planner.plan(intent);
        taskSteps = plan.steps.map((s: any) => ({
          id: s.id,
          title: s.description,
          status: "pending",
        }));
        this.emit("agentEvent", sessionId, {
          type: "task_plan",
          steps: taskSteps,
        } as WSMessage);
      } catch { /* task planning is optional */ }
    }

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
        if (event.type === "context_info") {
          this.emit("agentEvent", sessionId, {
            type: "context_hint",
            hint: {
              label: `已引用 ${(event as any).metadata?.turnsRetrieved?.length || 0} 轮历史`,
              topics: (event as any).metadata?.topicsReferenced || [],
              turnCount: (event as any).metadata?.turnsRetrieved?.length || 0,
              keyFactCount: 0,
            },
          } as WSMessage);
          continue;
        }

        const wsMsg: WSMessage = {
          type: event.type as WSMessage["type"],
          content: (event as any).content,
          toolName: (event as any).toolName,
          toolCallId: (event as any).toolCallId,
          riskLevel: (event as any).riskLevel,
          requiresApproval: (event as any).requiresApproval,
          params: (event as any).params,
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

        if (event.type === "tool_start" && taskSteps.length > 0) {
          const step = taskSteps.find((s) => s.status === "pending");
          if (step) {
            step.status = "running";
            this.emit("agentEvent", sessionId, {
              type: "task_step",
              stepId: step.id,
              status: "running",
            } as WSMessage);
          }
        } else if (event.type === "tool_end" && taskSteps.length > 0) {
          const step = taskSteps.find((s) => s.status === "running");
          if (step) {
            step.status = "completed";
            this.emit("agentEvent", sessionId, {
              type: "task_step",
              stepId: step.id,
              status: "completed",
              detail: String((event as any).toolName || ""),
            } as WSMessage);
          }
        }

        if (event.type === "tool_end") {
          const toolName = (event as any).toolName || "";
          const fileTools = ["write_file", "write_files", "apply_patch", "edit_file", "create_file"];
          if (fileTools.includes(toolName)) {
            this.emit("agentEvent", sessionId, {
              type: "file_changed",
              filePath: ((event as any).params?.path || (event as any).params?.filePath || ""),
            } as WSMessage);
          }
        }
      }

      if (taskSteps.length > 0) {
        this.emit("agentEvent", sessionId, { type: "task_done" } as WSMessage);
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
