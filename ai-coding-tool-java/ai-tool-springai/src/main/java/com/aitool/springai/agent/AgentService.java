package com.aitool.springai.agent;

import com.aitool.springai.config.ChatModelFactory;
import com.aitool.springai.config.ConfigService;
import com.aitool.springai.memory.SessionMemoryService;
import com.aitool.springai.model.Protocol;
import com.aitool.springai.rag.RagService;
import com.aitool.springai.ws.WsSessionRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Agent 编排服务（核心）：串联「意图分析 → 任务规划 → HITL 授权门 → 逐步执行(RAG+Skills+工具) → 收尾」。
 * <p>对齐 ai-tool-core 的 AgentLoop 与 Python deepagent 的 runner：以零改动方式驱动现有 Vue 前端。
 * 执行在独立线程进行，不阻塞 WebSocket。</p>
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@Service
public class AgentService {

    /** 日志（SLF4J）。 */
    private static final Logger log = LoggerFactory.getLogger(AgentService.class);
    /** 单轮任务规划允许的最大步骤数。 */
    private static final int MAX_PLAN_STEPS = 12;
    /** 单步执行失败后的最大重试次数。 */
    private static final int MAX_RETRY = 2;

    /** 配置服务：读取/保存 config.json、解析当前激活 provider。 */
    private final ConfigService configService;
    /** ChatModel 工厂：按 provider 构建聊天/嵌入模型（带缓存）。 */
    private final ChatModelFactory chatModelFactory;
    /** 意图分析器：判断用户请求是否需要走任务规划。 */
    private final IntentAnalyzer intentAnalyzer;
    /** 任务规划器：把目标拆为有序步骤树并拍平为线性步骤。 */
    private final TaskPlanner taskPlanner;
    /** HITL 授权策略：判定步骤是否需用户确认。 */
    private final ConfirmationPolicy confirmationPolicy;
    /** ReactAgent 工厂：按会话装配系统提示 / 工具 / RAG 上下文。 */
    private final ReactAgentFactory reactAgentFactory;
    /** 单步执行器：运行 ReactAgent 的 ReAct 循环。 */
    private final StepExecutor stepExecutor;
    /** 会话记忆服务：按 sessionId 维护滚动对话历史。 */
    private final SessionMemoryService memoryService;
    /** 本地 RAG 服务：检索增强上下文（默认关闭）。 */
    private final RagService ragService;
    /** WebSocket 会话注册表：事件广播 + 授权门 Future。 */
    private final WsSessionRegistry registry;

    /** 各会话的取消标志（AtomicBoolean），用于中断执行并唤醒阻塞在授权门的循环。 */
    private final ConcurrentHashMap<String, AtomicBoolean> cancelled = new ConcurrentHashMap<>();

    public AgentService(ConfigService configService, ChatModelFactory chatModelFactory,
                        IntentAnalyzer intentAnalyzer, TaskPlanner taskPlanner,
                        ConfirmationPolicy confirmationPolicy, ReactAgentFactory reactAgentFactory,
                        StepExecutor stepExecutor, SessionMemoryService memoryService,
                        RagService ragService, WsSessionRegistry registry) {
        this.configService = configService;
        this.chatModelFactory = chatModelFactory;
        this.intentAnalyzer = intentAnalyzer;
        this.taskPlanner = taskPlanner;
        this.confirmationPolicy = confirmationPolicy;
        this.reactAgentFactory = reactAgentFactory;
        this.stepExecutor = stepExecutor;
        this.memoryService = memoryService;
        this.ragService = ragService;
        this.registry = registry;
    }

    /**
     * 处理一轮用户消息（在独立线程调用，不阻塞 WebSocket）。
     *
     * <p>编排完整链路：记录用户消息 → 按配置与意图决定是否规划 → 若需授权则阻塞等待前端
     * {@code plan_confirm_result} → 逐步执行（每步带重试）→ 下发结果。异常时下发 error 事件。</p>
     *
     * @param sessionId  会话 ID，用于记忆、工具广播与授权门定位（不可为空）
     * @param content    用户消息正文（不可为 null/blank，否则直接返回）
     * @param workspaceDir 工作区根目录；为空时回退 config.json 的 workspaceRoot
     */
    public void handleUserMessage(String sessionId, String content, String workspaceDir) {
        cancelled.put(sessionId, new AtomicBoolean(false));
        memoryService.recordUser(sessionId, content);
        try {
            ChatModel chatModel = chatModelFactory.getChatModel(configService.getActiveProvider());
            String root = (workspaceDir != null && !workspaceDir.isBlank())
                    ? workspaceDir : configService.getConfig().getWorkspaceRoot();

            Boolean planningEnabled = configService.getConfig().getTaskPlanningEnabled();
            List<PlanStep> steps;
            if (planningEnabled != null && planningEnabled
                    && intentAnalyzer.requiresPlan(chatModel, content)) {
                steps = taskPlanner.plan(chatModel, content, MAX_PLAN_STEPS);
                for (PlanStep s : steps) {
                    s.needsApproval = confirmationPolicy.needsApproval(s);
                }
                registry.send(sessionId, Protocol.taskPlan(this.toProtocolList(steps)));

                List<PlanStep> pending = steps.stream().filter(s -> s.needsApproval).toList();
                if (!pending.isEmpty()) {
                    List<String> pendingIds = pending.stream().map(s -> s.id).toList();
                    registry.send(sessionId, Protocol.taskPlanConfirm(steps.size(), pending.size(), pendingIds));
                    // HITL 授权门：阻塞等待前端 plan_confirm_result
                    Protocol.PlanConfirm confirm = registry.newPlanConfirm(sessionId).get();
                    if (confirm == null || !confirm.approved) {
                        registry.send(sessionId, Protocol.taskPause("用户取消 / 未授权"));
                        return;
                    }
                    if (confirm.approvedStepIds != null && !confirm.approvedStepIds.isEmpty()) {
                        // 仅执行被授权的步骤（其余视为跳过）
                        steps = steps.stream()
                                .filter(s -> !s.needsApproval || confirm.approvedStepIds.contains(s.id))
                                .toList();
                    }
                }
            } else {
                PlanStep single = new PlanStep("0", "处理请求", content, "simple", 0, "0", "");
                steps = List.of(single);
            }

            executeSteps(sessionId, chatModel, root, content, steps);
        } catch (Exception e) {
            log.error("处理消息失败 session={}", sessionId, e);
            registry.send(sessionId, Protocol.error("处理失败: " + e.getMessage()));
        }
    }

    private void executeSteps(String sessionId, ChatModel chatModel, String root,
                              String goal, List<PlanStep> steps) {
        List<String> completed = new ArrayList<>();
        StringBuilder summary = new StringBuilder();
        for (PlanStep step : steps) {
            if (this.isCancelled(sessionId)) {
                registry.send(sessionId, Protocol.taskPause("已取消"));
                break;
            }
            registry.send(sessionId, Protocol.taskStep(step.id, "running", step.title));
            step.status = "running";

            String focused = buildFocusedPrompt(goal, completed, step, sessionId);
            // 每步构建独立的 ReactAgent（含该会话的工具广播 + 技能上下文 + RAG）
            var agent = reactAgentFactory.buildStepAgent(sessionId, chatModel, root, goal);

            String result = "";
            boolean ok = false;
            for (int attempt = 0; attempt <= MAX_RETRY; attempt++) {
                if (this.isCancelled(sessionId)) {
                    break;
                }
                step.retryCount = attempt;
                result = stepExecutor.execute(agent, focused);
                if (!result.startsWith("步骤执行出错") && !result.startsWith("ERROR")) {
                    ok = true;
                    break;
                }
                log.warn("步骤 {} 第 {} 次重试", step.id, attempt + 1);
            }

            if (!ok) {
                step.status = "failed";
                registry.send(sessionId, Protocol.taskStep(step.id, "failed", step.title));
                registry.send(sessionId, Protocol.taskPause("步骤失败（已达重试上限）: " + step.title));
                // 跳过剩余步骤
                for (PlanStep rest : steps.subList(steps.indexOf(step) + 1, steps.size())) {
                    rest.status = "skipped";
                    registry.send(sessionId, Protocol.taskStep(rest.id, "skipped", rest.title));
                }
                break;
            }

            step.status = "done";
            registry.send(sessionId, Protocol.taskStep(step.id, "done", step.title));
            registry.send(sessionId, Protocol.text(result, true));
            completed.add("- [" + step.title + "] " + result);
            summary.append(step.title).append("; ");
            memoryService.recordAssistant(sessionId, result);
        }

        if (!this.isCancelled(sessionId)) {
            String finalSummary = summary.length() > 0 ? summary.toString() : "已完成";
            registry.send(sessionId, Protocol.taskDone(finalSummary));
        }
    }

    private String buildFocusedPrompt(String goal, List<String> completed, PlanStep step, String sessionId) {
        StringBuilder sb = new StringBuilder();
        sb.append("整体目标：\n").append(goal).append("\n\n");
        if (!completed.isEmpty()) {
            sb.append("已完成步骤结果：\n").append(String.join("\n", completed)).append("\n\n");
        }
        sb.append("当前步骤：").append(step.title).append("\n").append(step.description).append("\n\n");
        sb.append("请只完成「当前步骤」，不要重复已完成的步骤。\n");
        String hist = memoryService.historyContext(sessionId);
        if (!hist.isBlank()) {
            sb.append("\n对话历史：\n").append(hist);
        }
        return sb.toString();
    }

    /** 前端确认结果（由 WebSocketHandler 调用，唤醒阻塞的授权门）。 */
    public void handlePlanConfirm(String sessionId, Protocol.PlanConfirm confirm) {
        registry.completePlanConfirm(sessionId, confirm);
    }

    /** 取消当前运行。 */
    public void handleCancel(String sessionId) {
        AtomicBoolean flag = cancelled.computeIfAbsent(sessionId, k -> new AtomicBoolean(false));
        flag.set(true);
        // 唤醒可能阻塞在授权门的循环
        registry.completePlanConfirm(sessionId, new Protocol.PlanConfirm("plan_confirm_result", sessionId, false, null));
    }

    private boolean isCancelled(String sessionId) {
        AtomicBoolean flag = cancelled.get(sessionId);
        return flag != null && flag.get();
    }

    /**
     * 把内部 {@link PlanStep} 列表映射为前端协议 {@link Protocol.TaskPlanStep} 列表。
     *
     * @param steps 内部步骤列表（不可为 null）
     * @return 协议步骤列表
     */
    private List<Protocol.TaskPlanStep> toProtocolList(List<PlanStep> steps) {
        List<Protocol.TaskPlanStep> out = new ArrayList<>();
        for (PlanStep s : steps) {
            out.add(s.toProtocol());
        }
        return out;
    }
}
