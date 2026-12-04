package com.moforge.springai.rest;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 健康检查：始终开放（对齐 deepagent /api/health）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@RestController
public class HealthController {

    /**
     * 健康检查：返回后端状态、技术栈与版本（始终开放）。
     *
     * @return 健康状态信息
     */
    @GetMapping("/api/health")
    public Map<String, Object> health() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("status", "ok");
        m.put("backend", "ai-tool-springai");
        m.put("stack", "Spring AI Alibaba 1.1.2.0 (ReactAgent / Graph / MCP)");
        m.put("version", "0.1.0");
        return m;
    }
}
