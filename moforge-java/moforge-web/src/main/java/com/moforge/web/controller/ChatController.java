package com.moforge.web.controller;

import com.moforge.web.dto.ChatRequest;
import com.moforge.web.service.AgentWebService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 聊天接口：接收用户消息并触发后端 Agent 执行。
 *
 * <p>该控制器仅负责<b>接收与校验请求</b>，真正的 Agent 运行在
 * {@link AgentWebService} 中通过 WebSocket 异步推送结果。因此 {@code /send} 接口
 * 立即返回 {@code accepted}，客户端需另连 {@code /ws/chat} 获取流式事件。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */

@RestController
@RequestMapping("/api/chat")
public class ChatController {

    /**
     * 注入的 Agent 业务服务，承担实际执行与取消逻辑。
     */
    private final AgentWebService agentService;

    /**
     * 构造器注入 {@link AgentWebService}。
     *
     * @param agentService Agent 业务服务
     */
    public ChatController(AgentWebService agentService) {
        this.agentService = agentService;
    }

    /**
     * POST /api/chat/send — 提交一条用户消息并启动该会话的 Agent。
     *
     * <p>校验 sessionId 与 message 非空后，异步启动 Agent（非阻塞），
     * 立即返回 {@code accepted} 提示客户端通过 WebSocket 接收后续事件。</p>
     *
     * @param request 聊天请求，含会话 ID、消息文本与可选的模型配置
     * @return 200 且 status=accepted（已受理）；400 若缺少必填字段
     */
    @PostMapping("/send")
    public ResponseEntity<Map<String, String>> sendMessage(@RequestBody ChatRequest request) {
        if (request.getSessionId() == null || request.getMessage() == null) {
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "sessionId and message are required"));
        }

        agentService.runAgent(
                request.getSessionId(),
                request.getMessage(),
                request.getConfig()
        );

        return ResponseEntity.ok(Map.of(
                "sessionId", request.getSessionId(),
                "status", "accepted",
                "message", "Agent started, connect via WebSocket"
        ));
    }

    /**
     * POST /api/chat/cancel — 取消某个会话正在运行的 Agent。
     *
     * @param body 请求体，需含 {@code sessionId} 字段
     * @return 200 且 status=cancelled
     */
    @PostMapping("/cancel")
    public ResponseEntity<Map<String, String>> cancel(@RequestBody Map<String, String> body) {
        String sessionId = body.get("sessionId");
        agentService.cancelAgent(sessionId);
        return ResponseEntity.ok(Map.of("sessionId", sessionId, "status", "cancelled"));
    }
}
