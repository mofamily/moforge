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
  toolResults?: {
    toolCallId?: string;
    name: string;
    result: { success: boolean; output?: string; error?: string };
    stepId?: string;
    stepTitle?: string;
    stepIndex?: number;
  }[];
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

function isPureKnowledgeQuery(message: string | any[]): boolean {
  const text = typeof message === 'string' ? message : message.map((b: any) => b.type === 'text' ? b.text : '').join(' ');
  const knowledgePatterns = [
    /^你知道/, /^你了解/, /^你懂/, /^你会/, /^你听说过/,
    /什么是/, /是什么/, /介绍一下/, /解释一下/,
    /能跟我说说/, /讲讲/, /讲一下/,
    /do you know/i, /what is/i, /tell me about/i, /explain/i,
  ];
  const actionPatterns = [
    /创建/, /新建/, /生成/, /编写/, /写(一个|个)/, /添加/, /修改/, /删除/, /移除/,
    /帮我/, /给我/, /做一个/, /实现/,
    /运行/, /执行/, /启动/, /安装/,
    /查看/, /读取/, /找到/, /搜索/,
    /create/i, /build/i, /write/i, /implement/i, /run/i, /install/i,
    /fix/i, /debug/i, /refactor/i,
  ];

  const hasKnowledge = knowledgePatterns.some((p) => p.test(text));
  const hasAction = actionPatterns.some((p) => p.test(text));

  return hasKnowledge && !hasAction;
}

// 是否包含“动作意图”（创建/修改/运行/帮我…）。无动作意图的纯聊天/提问不进入 plan 模式，
// 直接运行，缓解“一步卡三步”体感。
function hasActionIntent(message: string | any[]): boolean {
  const text = typeof message === 'string' ? message : message.map((b: any) => b.type === 'text' ? b.text : '').join(' ');
  const actionPatterns = [
    /创建/, /新建/, /生成/, /编写/, /写(一个|个)/, /添加/, /修改/, /删除/, /移除/,
    /帮我/, /给我/, /做一个/, /实现/, /格式化/, /重构/,
    /运行/, /执行/, /启动/, /安装/, /部署/,
    /查看/, /读取/, /找到/, /搜索/, /检查/,
    /create/i, /build/i, /write/i, /implement/i, /run/i, /install/i,
    /fix/i, /debug/i, /refactor/i, /deploy/i,
  ];
  return actionPatterns.some((p) => p.test(text));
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
  private pendingPlanConfirmations = new Map<string, { resolve: (approved: boolean) => void }>();
  private sessionManager: any = null;
  private sessionSteps = new Map<string, Map<string, { status: string; detail?: string; result?: string }>>();
  private sessionIntents = new Map<string, { goal: string; riskLevel: string }>();
  private sessionCurrentStep = new Map<string, { planId?: string; stepId: string; stepIndex: number; stepTitle: string }>();
  private sessionStepTitles = new Map<string, Map<string, string>>();

  private getSessionMgr(): any {
    if (!this.sessionManager && getSessionManagerFn) {
      this.sessionManager = getSessionManagerFn();
    }
    return this.sessionManager;
  }

  async getMessages(sessionId: string): Promise<StoredMessage[]> {
    await loadCore();
    const mgr = this.getSessionMgr();
    if (mgr) {
      const raw = mgr.loadSession(sessionId);
      return raw.map((m: any) => ({
        id: m.id || crypto.randomUUID(),
        role: m.role as StoredMessage['role'],
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''),
        toolCalls: m.tool_calls || undefined,
        toolResults: m.toolResults || undefined,
        timestamp: m.timestamp || Date.now(),
      }));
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
    const planEntry = this.pendingPlanConfirmations.get(sessionId);
    if (planEntry) {
      planEntry.resolve(false);
      this.pendingPlanConfirmations.delete(sessionId);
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

  approvePlan(sessionId: string, approved: boolean): void {
    const entry = this.pendingPlanConfirmations.get(sessionId);
    if (entry) {
      this.pendingPlanConfirmations.delete(sessionId);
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

    // 缺 API Key 时提前给出清晰提示，避免用 "placeholder" 当 key 触发一堆莫名 401
    if (!config.apiKey || config.apiKey.trim() === "") {
      const tip = "⚠️ 尚未配置 API Key，无法调用大模型。请先在设置面板填写 API Key 后重试。";
      this.emit("agentEvent", sessionId, { type: "error", content: tip } as any);
      this.addMessage(sessionId, {
        id: crypto.randomUUID(),
        role: "system",
        content: tip,
        timestamp: Date.now(),
      });
      return;
    }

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
          // 从确认消息中提取工具名，格式: "即将执行 <toolName> ..."
          const toolMatch = confirmMessage.match(/即将执行\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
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
        ragService: this.ragService,
        sessionId,
      });

      // 加载历史对话消息到 Agent 上下文中
      try {
        const mgr = this.getSessionMgr();
        if (mgr) {
          const rawMessages = mgr.loadSession(sessionId);
          if (rawMessages && rawMessages.length > 0) {
            const history: any[] = [];
            for (const m of rawMessages) {
              if (m.role === 'system') continue;
              const msg: any = {
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content,
              };
              if (m.tool_calls) msg.tool_calls = m.tool_calls;
              history.push(msg);
              // 将工具结果转换为 context 中的 tool 消息
              if (m.role === 'assistant' && m.toolResults && m.toolResults.length > 0) {
                for (const tr of m.toolResults) {
                  if (tr.toolCallId) {
                    history.push({
                      role: 'tool' as const,
                      content: typeof tr.result?.output === 'string' ? tr.result.output : tr.result?.error || '',
                      tool_call_id: tr.toolCallId,
                    });
                  }
                }
              }
            }
            // 排除最后一条 user 消息（当前消息即将发送）
            while (history.length > 0 && history[history.length - 1].role === 'user') {
              history.pop();
            }
            if (history.length > 0) {
              agent.loadHistory(history);
            }
          }
        }
      } catch (err) {
        console.error(`[AgentService] 加载会话 ${sessionId} 历史消息失败:`, err);
      }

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
    let rawPlan: any = null;
    let useExecutePlan = false;

    const isKnowledgeQuestion = isPureKnowledgeQuery(message);

    if (IntentAnalyzer && TaskPlanner && provider && !isKnowledgeQuestion && hasActionIntent(message)) {
      try {
        const analyzer = new IntentAnalyzer(provider);
        const intent = await analyzer.analyze(message);
        this.sessionIntents.set(sessionId, {
          goal: intent.goal || message,
          riskLevel: intent.scope?.riskLevel || 'medium',
        });
        const planner = new TaskPlanner(provider);
        rawPlan = await planner.plan(intent);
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
              dependencies: (s.dependencies || []).map((d: number) => {
                const depStep = rawPlan.steps.find((ds: any) => ds.index === d)
                  || rawPlan.steps[d - 1];
                return depStep?.id || `step-${d}`;
              }),
              status: 'pending',
            })),
          };
          useExecutePlan = true;

          // 立即保存计划到数据库（确认前已持久化，历史对话可展示）
          try {
            const mgr = this.getSessionMgr();
            if (mgr) {
              mgr.saveTaskPlan({
                id: rawPlan.id,
                sessionId,
                userMessage: messageText,
                goal: this.sessionIntents.get(sessionId)?.goal || messageText,
                scope: 'auto',
                constraints: [],
                stepsCount: rawPlan.steps.length,
                status: 'pending',
                startedAt: new Date().toISOString(),
              });
              mgr.saveTaskSteps(rawPlan.id, rawPlan.steps.map((s: any) => ({
                id: s.id,
                index: s.index,
                title: s.description,
                description: s.expectedOutcome || s.description,
                status: 'pending',
                safety: (s.safety?.level || 'safe'),
                complexity: (s.complexity && s.complexity <= 3 ? 'simple' : s.complexity <= 7 ? 'moderate' : 'complex'),
                dependencies: (s.dependencies || []).map((d: number) => `step-${d}`),
              })));
            }
          } catch (e) {
            console.error('[AgentService] 保存计划到数据库失败:', e);
          }
        }
      } catch { /* task planning is optional */ }
    }

    try {
      if (useExecutePlan && plan) {
        // Use AutoConfirmGate to determine which steps need user confirmation
        let gateResult: { confirmed: any[]; pending: any[] };
        try {
          if (AutoConfirmGate) {
            const gate = new AutoConfirmGate({
              mode: 'direct',
              autoConfirm: {
                safeOperations: true,
                destructiveOperations: false,
                complexityThreshold: 5,
              },
              interrupt: { enabled: true, atAnyStep: true },
              evaluate: { autoSuggest: false, maxIterations: 3 },
            });
            gateResult = gate.checkAll(rawPlan.steps);
          } else {
            gateResult = { confirmed: rawPlan.steps, pending: [] };
          }
        } catch {
          gateResult = { confirmed: rawPlan.steps, pending: [] };
        }

        const needsConfirm = gateResult.pending.length > 0;

        if (needsConfirm) {
          // Mark pending steps as requiring confirmation
          for (const p of gateResult.pending) {
            p.requiresConfirm = true;
          }

          // Store promise BEFORE emitting to prevent theoretical race
          const confirmPromise = new Promise<boolean>((resolve) => {
            this.pendingPlanConfirmations.set(sessionId, { resolve });
          });

          this.emit("agentEvent", sessionId, {
            type: "task_plan_confirm",
            planId: plan.id,
            stepsCount: plan.steps.length,
            pendingCount: gateResult.pending.length,
            pendingSteps: gateResult.pending.map((s: any) => ({
              index: s.index,
              title: s.title || s.description || '',
              reason: s.safety?.reason || s.safety || '',
            })),
          } as any);

          const confirmed = await confirmPromise;

          if (!confirmed) {
            // 先发送文本消息让用户看到反馈
            this.emit("agentEvent", sessionId, {
              type: "text",
              content: "计划已被取消。您可以重新描述需求或提出其他问题，我会重新为您规划。",
            } as WSMessage);
            // 更新计划状态为已取消
            try {
              const mgr2 = this.getSessionMgr();
              if (mgr2) mgr2.updateTaskPlan(plan.id, { status: 'cancelled' });
            } catch {}
            this.emit("agentEvent", sessionId, {
              type: "task_done",
              planId: plan.id,
              status: "cancelled",
            } as any);
            this.addMessage(sessionId, {
              id: crypto.randomUUID(),
              role: "system",
              content: "计划已被用户取消",
              timestamp: Date.now(),
            });
            this.activeAgents.delete(sessionId);
            return;
          }
        }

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
      const mgr = this.getSessionMgr();
      if (mgr) {
        mgr.updateMessage(sessionId, assistantMsg.id, assistantMsg.content, assistantMsg.toolResults);
      }
      this.activeAgents.delete(sessionId);
      const planEntry = this.pendingPlanConfirmations.get(sessionId);
      if (planEntry) {
        planEntry.resolve(false);
        this.pendingPlanConfirmations.delete(sessionId);
      }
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
    } else if (event.type === "tool_end") {
      if (!assistantMsg.toolResults) assistantMsg.toolResults = [];
      const currentStep = this.sessionCurrentStep.get(sessionId);
      const result = event.result as any;
      const success = result?.success !== false;
      const output = typeof result?.output === "string"
        ? result.output
        : typeof result === "string"
          ? result
          : JSON.stringify(result);
      const errorText = typeof result?.error === "string" ? result.error : undefined;
      assistantMsg.toolResults.push({
        toolCallId: event.toolCallId,
        name: event.toolName || "",
        result: {
          success,
          output: success ? output : undefined,
          error: success ? undefined : (errorText || output),
        },
        stepId: currentStep?.stepId,
        stepTitle: currentStep?.stepTitle,
        stepIndex: currentStep?.stepIndex,
      });
      try {
        const mgr = this.getSessionMgr();
        if (mgr && currentStep?.stepId && currentStep?.planId) {
          const persistedToolCallId = event.toolCallId || crypto.randomUUID();
          mgr.batchInsertToolCalls([{
            id: persistedToolCallId,
            stepId: currentStep.stepId,
            planId: currentStep.planId,
            toolName: event.toolName || "",
            requestJson: JSON.stringify(event.params || {}),
            responseJson: JSON.stringify(event.result || {}),
            status: success ? "success" : "error",
            durationMs: 0,
          }]);

          const existingStep = (mgr.getTaskSteps(currentStep.planId) as any[]).find((s: any) => s.id === currentStep.stepId);
          const existingCalls = existingStep?.tool_calls_json ? JSON.parse(existingStep.tool_calls_json) : [];
          existingCalls.push({
            toolName: event.toolName || "",
            request: event.params || {},
            response: event.result || {},
            createdAt: new Date().toISOString(),
          });
          mgr.updateTaskStep(currentStep.stepId, {
            toolCallsJson: JSON.stringify(existingCalls),
          });
        }
      } catch { /* persistence is best-effort */ }
    }

    // Forward task events with full fidelity to the client
    if (event.type === "task_plan") {
      if (event.steps && event.steps.length > 0) {
        const titles = new Map<string, string>();
        for (const s of event.steps) {
          titles.set(s.id, s.title || s.description || '');
        }
        this.sessionStepTitles.set(sessionId, titles);
      }
      this.emit("agentEvent", sessionId, {
        type: "task_plan",
        planId: event.planId,
        steps: event.steps,
      } as any);
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.planId && event.steps) {
          // 计划已在生成时入库，此处仅更新为 running 状态
          mgr.updateTaskPlan(event.planId, {
            status: 'running',
            startedAt: new Date().toISOString(),
          });
          // 更新步骤状态
          for (const s of event.steps) {
            mgr.updateTaskStep(s.id, { status: 'pending' });
          }
        }
      } catch (e) { /* persistence is best-effort */ }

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

    // task_plan_confirm is handled in runAgent() before executePlan — skip here to avoid duplicate
    if (event.type === "task_plan_confirm") {
      this.emit("agentEvent", sessionId, {
        type: "task_plan_confirm",
        planId: event.planId,
        stepsCount: event.stepsCount,
      } as any);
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

        if (event.status === 'running') {
          const titles = this.sessionStepTitles.get(sessionId);
          const stepTitle = titles?.get(event.stepId) || event.detail || `步骤 ${(event.stepIndex || 0) + 1}`;
          this.sessionCurrentStep.set(sessionId, {
            planId: event.planId,
            stepId: event.stepId,
            stepIndex: event.stepIndex,
            stepTitle,
          });
        } else {
        this.sessionCurrentStep.delete(sessionId);
      }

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
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.stepId) {
          mgr.updateTaskStep(event.stepId, {
            status: event.status,
            resultSummary: event.result || event.detail || undefined,
            startedAt: event.status === 'running' ? new Date().toISOString() : undefined,
            completedAt: (event.status === 'completed' || event.status === 'failed')
              ? new Date().toISOString() : undefined,
          } as any);
          if (event.planId && event.stepIndex !== undefined) {
            mgr.updateTaskPlan(event.planId, { currentStepIndex: event.stepIndex } as any);
          }
        }
      } catch (e) { /* persistence is best-effort */ }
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
      // 先发送完成总结文本，再发 task_done（避免前端提前关 WS 导致丢包）
      const steps = this.sessionSteps.get(sessionId);
      const completed = steps ? Array.from(steps.values()).filter((s: any) => s.status === "completed").length : 0;
      const total = steps ? steps.size : 0;
      const summaryText = typeof event.summary === 'string' && event.summary.trim()
        ? event.summary.trim()
        : `任务执行已结束${total > 0 ? `，共完成 ${completed}/${total} 个步骤` : ''}。`;
      this.emit("agentEvent", sessionId, {
        type: "text",
        content: `\n\u2063SUMMARY\u2063\n${summaryText}`,
      } as WSMessage);

      this.emit("agentEvent", sessionId, {
        type: "task_done",
        planId: event.planId,
        status: event.status,
        summary: event.summary,
      } as any);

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
        this.sessionCurrentStep.delete(sessionId);
        this.sessionStepTitles.delete(sessionId);
      }
      try {
        const mgr = this.getSessionMgr();
        if (mgr && event.planId) {
          mgr.updateTaskPlan(event.planId, {
            status: event.status === 'completed' ? 'completed' :
                    event.status === 'cancelled' ? 'cancelled' : 'failed',
            completedAt: new Date().toISOString(),
          } as any);
        }
      } catch (e) { /* persistence is best-effort */ }
      return;
    }

    if (event.type === "tool_start" || event.type === "tool_end") {
      const currentStep = this.sessionCurrentStep.get(sessionId);
      if (currentStep) {
        wsMsg.stepId = currentStep.stepId;
        wsMsg.stepIndex = currentStep.stepIndex;
        wsMsg.stepDescription = currentStep.stepTitle;
      }
    }

    this.emit("agentEvent", sessionId, wsMsg);

    if (event.type === "tool_end") {
      const toolName = event.toolName || "";
      const fileTools = ["write_file", "write_files", "apply_patch", "edit_file", "bash", "exec"];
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
    const planEntry = this.pendingPlanConfirmations.get(sessionId);
    if (planEntry) {
      planEntry.resolve(false);
      this.pendingPlanConfirmations.delete(sessionId);
    }
  }
}

export const agentService = new AgentService();
