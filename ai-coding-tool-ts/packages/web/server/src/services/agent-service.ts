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
let AutoConfirmGate: any = null;
let Evaluator: any = null;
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
  AutoConfirmGate = (core as any).AutoConfirmGate;
  Evaluator = (core as any).Evaluator;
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
  execution?: {
    autoConfirmSafe?: boolean;
    autoConfirmDestructive?: boolean;
  };
}): string {
  return `${config.providerId}|${config.model}|${config.baseURL}|${config.execution?.autoConfirmSafe ? 1 : 0}|${config.execution?.autoConfirmDestructive ? 1 : 0}`;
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
  private sessionSteps = new Map<string, Map<string, { status: string; detail?: string; result?: string }>>();
  private sessionIntents = new Map<string, { goal: string; riskLevel: string }>();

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
    message: string | { type: string; text?: string; image_url?: { url: string } }[],
    config: {
      providerId: string;
      apiKey: string;
      model: string;
      baseURL: string;
      maxTurns: number;
      toolTimeout: number;
      projectPath?: string;
      execution?: {
        autoConfirmSafe?: boolean;
        autoConfirmDestructive?: boolean;
      };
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
          // 从确认消息中提取工具名，格式: "即将执行 <toolName>，参数: ..."
          const toolMatch = confirmMessage.match(/即将执行\s+(\S+)[，,]/);
          const toolName = toolMatch ? toolMatch[1] : '';
          const toolObj = registry.get(toolName);
          const riskLevel = toolObj?.riskLevel || 'moderate';
          const autoConfirmSafe = config.execution?.autoConfirmSafe !== false;
          const autoConfirmDestructive = config.execution?.autoConfirmDestructive === true;

          if ((riskLevel === 'safe' || riskLevel === 'moderate') && autoConfirmSafe) {
            this.emit("agentEvent", sessionId, {
              type: "text",
              content: `已自动批准工具执行: ${toolName || '未知工具'}。`,
            } as WSMessage);
            resolve(true);
            return;
          }

          if (riskLevel === 'dangerous' && autoConfirmDestructive) {
            this.emit("agentEvent", sessionId, {
              type: "text",
              content: `已自动批准高风险工具执行: ${toolName || '未知工具'}。`,
            } as WSMessage);
            resolve(true);
            return;
          }

          const confirmId = crypto.randomUUID();
          this.pendingConfirmations.set(confirmId, { resolve, sessionId });

          this.emit("agentEvent", sessionId, {
            type: "confirm_required",
            confirmId,
            message: confirmMessage,
            toolName,
            riskLevel,
          } as any);

          this.emit("agentEvent", sessionId, {
            type: "text",
            content: `需要你确认后继续执行: ${confirmMessage}`,
          } as WSMessage);
        });
      };

      agent = new AgentLoop({
        provider,
        toolRegistry: registry,
        model: config.model,
        maxTurns: config.maxTurns || 30,
        toolTimeout: (config.toolTimeout || 120) * 1000,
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

    const messageText = typeof message === 'string' ? message : message.find((b: any) => b.type === 'text')?.text || '';
    this.addMessage(sessionId, {
      id: crypto.randomUUID(),
      role: "user",
      content: messageText,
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

    // Determine execution mode: plan-based or classic
    let plan: any = null;
    let useExecutePlan = false;
    if (IntentAnalyzer && TaskPlanner && provider) {
      try {
        const analyzer = new IntentAnalyzer(provider);
        const intent = await analyzer.analyze(message);
        this.sessionIntents.set(sessionId, {
          goal: intent.goal || message,
          riskLevel: intent.scope?.riskLevel || 'medium',
        });
        const planner = new TaskPlanner(provider);
        const rawPlan = await planner.plan(intent);
        if (rawPlan && rawPlan.steps && rawPlan.steps.length > 0) {
          // Convert planner TaskStep[] to PlanStep[] for AgentLoop
          plan = {
            id: rawPlan.id,
            totalComplexity: rawPlan.totalComplexity,
            estimatedDuration: rawPlan.estimatedDuration,
            steps: rawPlan.steps.map((s: any) => ({
              id: s.id,
              index: s.index,
              description: s.description,
              expectedOutcome: s.description,
              safety: (s.safety?.level === 'safe' ? 'safe' : s.safety?.level === 'danger' ? 'dangerous' : 'risky') as any,
              complexity: ((c: number) => c <= 3 ? 'simple' : c <= 7 ? 'moderate' : 'complex')(s.complexity ?? 3) as any,
              dependencies: (s.dependencies || []).map((d: number) => `auto-dep-${d}`),
              status: 'pending',
            })),
          };
          useExecutePlan = true;

          if (AutoConfirmGate) {
            const execConfig = {
              mode: 'direct' as const,
              autoConfirm: { safeOperations: true, destructiveOperations: false, complexityThreshold: 7 },
              interrupt: { enabled: false, atAnyStep: false },
              evaluate: { autoSuggest: false, maxIterations: 3 },
            };
            const gate = new AutoConfirmGate(execConfig);
            const { confirmed, pending } = gate.checkAll(plan.steps);
            if (pending.length > 0) {
              for (const step of pending) {
                step.requiresConfirm = true;
                step.confirmReason = step.safety === 'dangerous'
                  ? `危险操作需要确认: ${step.description}`
                  : `复杂度超过阈值: ${step.description}`;
              }
            }
          }
        }
      } catch { /* task planning is optional */ }
    }

    try {
      if (useExecutePlan && plan) {
        for await (const event of agent.executePlan(message, plan)) {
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
          this.processAgentEvent(sessionId, event, assistantMsg);
        }
      } else {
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
          this.processAgentEvent(sessionId, event, assistantMsg);
        }
      }
    } finally {
      this.activeAgents.delete(sessionId);
    }
  }

  private processAgentEvent(sessionId: string, event: any, assistantMsg: StoredMessage): void {
    const wsMsg: WSMessage = {
      type: event.type as WSMessage["type"],
      content: event.content,
      toolName: event.toolName,
      toolCallId: event.toolCallId,
      riskLevel: event.riskLevel,
      requiresApproval: event.requiresApproval,
      params: event.params,
      result: event.result,
      message: event.message,
    };

    if (event.type === "text") {
      assistantMsg.content += event.content || "";
    } else if (event.type === "tool_start") {
      this.addMessage(sessionId, {
        id: crypto.randomUUID(),
        role: "tool",
        content: `Tool: ${event.toolName || ""}`,
        timestamp: Date.now(),
      });
    } else if (event.type === "tool_end") {
      if (!assistantMsg.toolResults) assistantMsg.toolResults = [];
      assistantMsg.toolResults.push({
        name: event.toolName || "",
        result: { success: true, output: JSON.stringify(event.result) },
      });
    }

    // Forward task events with full fidelity to the client
    if (event.type === "task_plan") {
      this.emit("agentEvent", sessionId, {
        type: "task_plan",
        planId: event.planId,
        steps: event.steps,
      } as any);

      // 发送 text 事件展示计划概要
      const planSummary = event.steps && event.steps.length > 0
        ? `任务计划 (共 ${event.steps.length} 步):\n${event.steps.map((s: any, i: number) => `  ${i + 1}. ${s.title || s.description}`).join("\n")}`
        : "开始执行任务计划";
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: planSummary,
      } as WSMessage);

      return;
    }

    if (event.type === "task_step") {
      let steps = this.sessionSteps.get(sessionId);
      if (!steps) {
        steps = new Map();
        this.sessionSteps.set(sessionId, steps);
      }
      steps.set(event.stepId, {
        status: event.status,
        detail: event.detail,
        result: event.result,
      });

      this.emit("agentEvent", sessionId, {
        type: "task_step",
        planId: event.planId,
        stepId: event.stepId,
        stepIndex: event.stepIndex,
        status: event.status,
        detail: event.detail,
        result: event.result,
        retryCount: event.retryCount,
      } as any);

      // 同步发送 text 事件，让聊天面板展示步骤请求/响应
      let stepText = "";
      if (event.status === "running") {
        stepText = `步骤 ${(event.stepIndex ?? 0) + 1} 请求：${event.detail || ""}${event.retryCount ? `（重试 ${event.retryCount} 次）` : ""}`;
      } else if (event.status === "completed") {
        stepText = `步骤 ${(event.stepIndex ?? 0) + 1} 响应：${event.result || event.detail || ""}${event.retryCount ? `（重试 ${event.retryCount} 次）` : ""}`;
      } else if (event.status === "failed") {
        stepText = `步骤 ${(event.stepIndex ?? 0) + 1} 响应失败：${event.result || event.detail || "未知错误"}${event.retryCount ? `（重试 ${event.retryCount} 次）` : ""}`;
      }
      if (stepText) {
        this.emit("agentEvent", sessionId, {
          type: "text",
          content: stepText,
        } as WSMessage);
      }

      return;
    }

    if (event.type === "task_pause") {
      this.emit("agentEvent", sessionId, {
        type: "task_pause",
        planId: event.planId,
        stepId: event.stepId,
        reason: event.reason,
        message: event.message,
      } as any);

      // 发送暂停文本
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `任务暂停: ${event.message || event.reason || "等待处理"}`,
      } as WSMessage);

      return;
    }

    if (event.type === "task_done") {
      this.emit("agentEvent", sessionId, {
        type: "task_done",
        planId: event.planId,
      } as any);

      // 发送完成文本
      const steps = this.sessionSteps.get(sessionId);
      const completed = steps ? Array.from(steps.values()).filter((s: any) => s.status === "completed").length : 0;
      const total = steps ? steps.size : 0;
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `所有步骤已完成${total > 0 ? ` (${completed}/${total})` : ""}。`,
      } as WSMessage);

      if (Evaluator) {
        const steps = this.sessionSteps.get(sessionId);
        const intent = this.sessionIntents.get(sessionId);
        if (steps && intent && steps.size > 0) {
          const stepsList = Array.from(steps.entries()).map(([id, step], idx) => ({
            index: idx,
            id,
            description: step.detail || `Step ${id}`,
            status: (step.status === 'completed' ? 'completed' :
                     step.status === 'failed' ? 'failed' : 'skipped') as any,
          }));
          const succeeded = stepsList.filter(s => s.status === 'completed').length;
          const failed = stepsList.filter(s => s.status === 'failed').length;

          const evaluationResult = {
            goalAchieved: failed === 0,
            steps: stepsList,
            summary: { succeeded, failed, skipped: stepsList.length - succeeded - failed },
          };

          const configKey = this.sessionConfigKeys.get(sessionId);
          const provider = configKey ? this.providerCache.get(configKey) : null;
          if (provider) {
            const sessionIntentData = { ...intent };
            void (async () => {
              try {
                const evaluator = new Evaluator(provider, { maxAutoIterations: 3, autoSuggestEnabled: true });
                const evalResult = await evaluator.evaluate(
                  evaluationResult as any,
                  { goal: sessionIntentData.goal, scope: { riskLevel: sessionIntentData.riskLevel }, constraints: [], missingInfo: [], files: [], operations: [] },
                  0,
                );
                if (!evalResult.goalAchieved && evalResult.suggestions.length > 0) {
                  for (const suggestion of evalResult.suggestions) {
                    console.log(`[Evaluator] 待改进: ${suggestion}`);
                  }
                }
              } catch { /* evaluator is best-effort */ }
            })();
          }
        }
        this.sessionSteps.delete(sessionId);
        this.sessionIntents.delete(sessionId);
      }
      return;
    }

    this.emit("agentEvent", sessionId, wsMsg);

    if (event.type === "tool_end") {
      const toolName = event.toolName || "";
      const fileTools = ["write_file", "write_files", "apply_patch", "edit_file"];
      if (fileTools.includes(toolName)) {
        this.emit("agentEvent", sessionId, {
          type: "file_changed",
          filePath: (event.params?.path || event.params?.filePath || ""),
        } as WSMessage);
      }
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
