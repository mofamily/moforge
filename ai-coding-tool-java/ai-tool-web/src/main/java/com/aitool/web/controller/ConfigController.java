package com.aitool.web.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/config")
public class ConfigController {

    private final Map<String, Object> config = new LinkedHashMap<>();

    public ConfigController() {
        config.put("activeProvider", "deepseek");
        config.put("providers", List.of(
                Map.of("id", "deepseek", "name", "DeepSeek", "baseURL", "https://api.deepseek.com/v1",
                        "apiKey", "", "model", "deepseek-chat", "description", "编程能力强，价格便宜"),
                Map.of("id", "qwen", "name", "通义千问", "baseURL", "https://dashscope.aliyuncs.com/compatible-mode/v1",
                        "apiKey", "", "model", "qwen-plus", "description", "中文能力强，性价比高")
        ));
        config.put("maxTurns", 30);
        config.put("toolTimeout", 120);
        config.put("fontSize", 14);
        config.put("theme", "dark");
    }

    @GetMapping
    public Map<String, Object> getConfig() {
        return config;
    }

    @PutMapping
    public Map<String, Object> updateConfig(@RequestBody Map<String, Object> updates) {
        config.putAll(updates);
        return config;
    }
}
