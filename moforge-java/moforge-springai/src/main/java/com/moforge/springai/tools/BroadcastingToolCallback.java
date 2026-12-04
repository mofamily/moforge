package com.moforge.springai.tools;

import com.moforge.springai.model.Protocol;
import com.moforge.springai.ws.WsSessionRegistry;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.ai.chat.model.ToolContext;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;

import java.util.UUID;

/**
 * 工具广播包装器：在调用真实 {@link ToolCallback} 前后，向 WS 会话下发
 * {@code tool_start} / {@code tool_end} 事件，使前端能看到工具执行过程。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public class BroadcastingToolCallback implements ToolCallback {

    /**
     * 关联的 WS 会话 ID，事件广播目标。
     */
    private final String sessionId;
    /**
     * 被包装的真实工具回调。
     */
    private final ToolCallback delegate;
    /**
     * WS 会话注册表，用于下发 tool_start/tool_end 事件。
     */
    private final WsSessionRegistry registry;

    /**
     * Broadcasting Tool Callback。
     *
     * @param sessionId session Id
     * @param delegate  delegate
     * @param registry  registry
     */
    public BroadcastingToolCallback(String sessionId, ToolCallback delegate, WsSessionRegistry registry) {
        this.sessionId = sessionId;
        this.delegate = delegate;
        this.registry = registry;
    }

    @Override

    /**
     * get Tool Definition。
     *
     * @return 执行结果
     */
    public ToolDefinition getToolDefinition() {
        return delegate.getToolDefinition();
    }

    @Override

    /**
     * call。
     *
     * @param toolInput tool Input
     *
     * @return 执行结果
     */
    public String call(String toolInput) {
        return call(toolInput, null);
    }

    @Override

    /**
     * call。
     *
     * @param toolInput tool Input
     * @param toolContext tool Context
     *
     * @return 执行结果
     */
    public String call(String toolInput, ToolContext toolContext) {
        String callId = UUID.randomUUID().toString();
        String name = getToolDefinition().name();
        // 透传工作区根目录给被包装工具（供路径守卫使用）
        ToolContext ctx = toolContext == null ? null : toolContext;
        registry.send(this.sessionId, Protocol.toolStart(callId, name, safeArgs(toolInput)));
        String result;
        try {
            result = delegate.call(toolInput, ctx);
        } catch (Exception e) {
            result = "ERROR: " + e.getMessage();
        }
        registry.send(this.sessionId, Protocol.toolEnd(callId, name,
                result == null ? "" : result.length() > 4000 ? result.substring(0, 4000) + "\n...[截断]" : result));
        return result;
    }

    /**
     * 把工具入参解析为 JSON 节点（供事件展示参数；解析失败原样回退）。
     */
    private Object safeArgs(String toolInput) {
        try {
            return new ObjectMapper().readTree(toolInput == null ? "{}" : toolInput);
        } catch (Exception e) {
            return toolInput;
        }
    }
}
