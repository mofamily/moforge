package com.aitool.web.controller;

import com.aitool.web.dto.ChatRequest;
import com.aitool.web.service.AgentWebService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/chat")
public class ChatController {

    private final AgentWebService agentService;

    public ChatController(AgentWebService agentService) {
        this.agentService = agentService;
    }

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

    @PostMapping("/cancel")
    public ResponseEntity<Map<String, String>> cancel(@RequestBody Map<String, String> body) {
        String sessionId = body.get("sessionId");
        agentService.cancelAgent(sessionId);
        return ResponseEntity.ok(Map.of("sessionId", sessionId, "status", "cancelled"));
    }
}
