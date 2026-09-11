package com.aitool.springai.rest;

import com.aitool.springai.config.AppConfig;
import com.aitool.springai.config.ConfigService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 配置接口：与 ai-tool-core / Python deepagent 共享 {@code ~/.ai-coding-tool/config.json}。
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@RestController
@RequestMapping("/api")
public class ConfigController {

    /** 配置服务：读取/保存 config.json。 */
    private final ConfigService configService;

    public ConfigController(ConfigService configService) {
        this.configService = configService;
    }

    /**
     * 读取当前配置。
     *
     * @return 当前 {@link AppConfig}
     */
    @GetMapping("/config")
    public AppConfig getConfig() {
        return configService.getConfig();
    }

    /**
     * 保存前端提交的配置（持久化到 config.json）。
     *
     * @param config 前端提交的完整配置
     * @return 成功标记
     * @throws Exception 写入失败（如磁盘不可写）
     */
    @PutMapping("/config")
    public Map<String, Object> putConfig(@RequestBody AppConfig config) throws Exception {
        configService.saveConfig(config);
        return Map.of("ok", true);
    }

    /**
     * 返回前端模型下拉清单（内置常见模型，实际以 config.json provider 为准）。
     *
     * @return 模型清单（id / name / provider）
     */
    @GetMapping("/config/models")
    public List<Map<String, String>> getModels() {
        return configService.listModels();
    }
}
