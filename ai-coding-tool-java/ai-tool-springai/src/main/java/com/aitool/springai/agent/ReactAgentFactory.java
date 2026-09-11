package com.aitool.springai.agent;

import com.alibaba.cloud.ai.graph.agent.ReactAgent;
import com.aitool.springai.config.ChatModelFactory;
import com.aitool.springai.memory.SessionMemoryService;
import com.aitool.springai.rag.RagService;
import com.aitool.springai.skill.SkillService;
import com.aitool.springai.tools.BuiltinTools;
import com.aitool.springai.tools.BroadcastingToolCallback;
import com.aitool.springai.ws.WsSessionRegistry;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.ToolCallbackProvider;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * ReactAgent 工厂：按会话装配「系统提示 + 技能上下文 + 工具（含 WS 广播包装）+ 可选 RAG/MCP」，
 * 产出 Spring AI Alibaba 的 {@link ReactAgent}（每步 ReAct 循环）。
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@Component
public class ReactAgentFactory {

    /** 内置工具集（文件读/写/列目录/grep/受限命令）。 */
    private final BuiltinTools builtinTools;
    /** 技能服务：提供常驻与按意图渐进披露的技能上下文。 */
    private final SkillService skillService;
    /** WebSocket 会话注册表：工具执行事件广播。 */
    private final WsSessionRegistry registry;
    /** 会话记忆服务：历史上下文注入。 */
    private final SessionMemoryService memoryService;
    /** 本地 RAG 服务：相关上下文检索（默认关闭）。 */
    private final RagService ragService;
    /** MCP 工具回调提供者（Spring AI 原生，可选，无启用 server 时为空）。 */
    private final ObjectProvider<ToolCallbackProvider> mcpProvider;

    public ReactAgentFactory(BuiltinTools builtinTools, SkillService skillService,
                             WsSessionRegistry registry, SessionMemoryService memoryService,
                             RagService ragService, ObjectProvider<ToolCallbackProvider> mcpProvider) {
        this.builtinTools = builtinTools;
        this.skillService = skillService;
        this.registry = registry;
        this.memoryService = memoryService;
        this.ragService = ragService;
        this.mcpProvider = mcpProvider;
    }

    /**
     * 为某会话构建一个用于执行单个步骤的 {@link ReactAgent}。
     *
     * <p>装配链路：① 内置工具 + MCP 工具统一包 WS 广播；② 系统提示 = 基础指令 + 技能上下文
     * （常驻 + 按意图渐进披露）+ 可选 RAG 上下文；③ 用 Spring AI Alibaba 的 builder 构建。</p>
     *
     * @param sessionId     会话 ID（用于工具广播与路径守卫）
     * @param chatModel     当前激活 provider 的聊天模型
     * @param workspaceRoot 工作区根目录（注入系统提示与工具守卫）
     * @param intent        用户意图（用于技能渐进式披露与 RAG 检索）
     * @return 装配完成的 ReactAgent
     */
    public ReactAgent buildStepAgent(String sessionId, ChatModel chatModel, String workspaceRoot, String intent) {
        // 1) 工具：内置工具 + MCP 工具，统一包一层 WS 广播
        List<ToolCallback> callbacks = new ArrayList<>();
        for (ToolCallback base : builtinTools.tools(workspaceRoot)) {
            callbacks.add(new BroadcastingToolCallback(sessionId, base, registry));
        }
        ToolCallbackProvider mcp = mcpProvider.getIfAvailable();
        if (mcp != null) {
            for (ToolCallback mc : mcp.getToolCallbacks()) {
                callbacks.add(new BroadcastingToolCallback(sessionId, mc, registry));
            }
        }

        // 2) 系统提示：基础指令 + 技能（常驻 + 按意图渐进式披露）+ RAG 上下文
        StringBuilder sys = new StringBuilder();
        sys.append("你是一个本地 AI 编程助手，帮助用户读写项目文件、执行受控命令、回答问题。\n");
        sys.append("始终基于工作区根目录操作，不要越权访问根目录以外的路径。\n");
        if (workspaceRoot != null && !workspaceRoot.isBlank()) {
            sys.append("当前工作区根目录：").append(workspaceRoot).append("\n");
        }
        sys.append(skillService.systemContext());
        sys.append(skillService.contextForIntent(intent == null ? "" : intent));
        if (ragService.isEnabled()) {
            String ragCtx = ragService.queryForIntent(intent == null ? "" : intent);
            if (!ragCtx.isBlank()) {
                sys.append("\n\n# 相关检索上下文（RAG）\n").append(ragCtx);
            }
        }

        // 3) 构建 ReactAgent（Spring AI Alibaba）
        return ReactAgent.builder()
                .name("step-agent")
                .model(chatModel)
                .instruction(sys.toString())
                .tools(callbacks)
                .build();
    }
}
