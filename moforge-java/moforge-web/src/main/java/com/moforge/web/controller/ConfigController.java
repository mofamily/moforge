package com.moforge.web.controller;

import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 配置接口：提供前端可用的模型供应商与运行参数。
 *
 * <p>当前以内存 {@link Map} 保存配置（{@code LinkedHashMap} 保证展示顺序），
 * 未做持久化；{@code deepseek}/{@code qwen} 为内置可选供应商，apiKey 为空时由前端填写。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */

@RestController
@RequestMapping("/api/config")
public class ConfigController {

    /**
     * 内存配置表（有序 Map 保证前端展示顺序），包含供应商列表与运行参数。
     */
    private final Map<String, Object> config = new LinkedHashMap<>();

    /**
     * Config Controller。
     */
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

    /**
     * GET /api/config — 返回当前所有配置（供应商列表与运行参数）。
     *
     * @return 配置键值对
     */
    @GetMapping
    public Map<String, Object> getConfig() {
        return this.config;
    }

    /**
     * PUT /api/config — 合并更新配置项并返回最新配置。
     *
     * @param updates 需要覆盖的配置键值对
     * @return 更新后的完整配置
     */
    @PutMapping
    public Map<String, Object> updateConfig(@RequestBody Map<String, Object> updates) {
        config.putAll(updates);
        return config;
    }
}
