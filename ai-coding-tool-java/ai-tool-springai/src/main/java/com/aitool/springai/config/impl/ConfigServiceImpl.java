package com.aitool.springai.config.impl;


import com.aitool.springai.config.AppConfig;

import com.aitool.springai.config.ConfigService;

import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.annotation.PostConstruct;

import org.springframework.beans.factory.annotation.Value;

import org.springframework.stereotype.Service;


import java.io.IOException;

import java.nio.file.Files;

import java.nio.file.Path;

import java.nio.file.Paths;

import java.util.List;

import java.util.Map;


/**
 * 配置服务：加载 / 保存 {@code ~/.ai-coding-tool/config.json}，并提供当前激活 provider、模型清单等。
 *
 * <p>与 ai-tool-core / Python deepagent 共享同一份配置文件，因此三者可无缝切换。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */

@Service

public class ConfigServiceImpl implements ConfigService {


    /**
     * JSON 解析器（读取/写入 config.json）。
     */

    private final ObjectMapper objectMapper = new ObjectMapper();

    /**
     * 配置文件绝对路径（已展开 ~ 为用户主目录）。
     */

    private final String configFilePath;


    /**
     * 内存中的当前配置（懒加载，首次访问时从磁盘读取）。
     */

    private AppConfig config;


    public ConfigServiceImpl(@Value("${ai.coding.tool.config-file:~/.ai-coding-tool/config.json}") String configFilePath) {
        this.configFilePath = expandHome(configFilePath);
    }


    /**
     * 初始化操作。
     */


    @PostConstruct

    public void init() {

        this.config = load();

    }


    /**
     * 读取配置；文件不存在则写入一份带默认 DeepSeek provider 的默认配置。
     */

    public AppConfig getConfig() {

        if (config == null) {

            this.config = this.load();

        }

        return this.config;

    }


    /**
     * 持久化配置（前端 PUT /api/config 调用）。
     */

    public synchronized void saveConfig(AppConfig newConfig) throws IOException {

        Path path = Paths.get(configFilePath);

        Files.createDirectories(path.getParent());

        objectMapper.writerWithDefaultPrettyPrinter().writeValue(path.toFile(), newConfig);

        this.config = newConfig;

    }


    /**
     * 当前激活的 provider 配置。
     */

    public AppConfig.ProviderConfig getActiveProvider() {

        return this.getConfig().resolveActive();

    }


    /**
     * 前端 /api/config/models 下拉用的模型清单（内置常见模型，实际以 config.json provider 为准）。
     */

    public List<Map<String, String>> listModels() {

        return List.of(

                Map.of("id", "deepseek-chat", "name", "DeepSeek Chat", "provider", "deepseek"),

                Map.of("id", "deepseek-reasoner", "name", "DeepSeek Reasoner", "provider", "deepseek"),

                Map.of("id", "qwen-plus", "name", "通义千问 Plus", "provider", "qwen"),

                Map.of("id", "qwen-max", "name", "通义千问 Max", "provider", "qwen"),

                Map.of("id", "gpt-4o", "name", "OpenAI GPT-4o", "provider", "openai"),

                Map.of("id", "qwen2.5:7b", "name", "Ollama Qwen2.5 7B（本地）", "provider", "ollama")

        );

    }


    /**
     * 启动时扫描技能目录的路径（来自配置，未设置则回退默认）。
     */

    public String skillsDir() {

        String dir = getConfig().getSkillsDir();

        return dir == null || dir.isBlank() ? expandHome("~/.ai-coding-tool/skills") : expandHome(dir);

    }


    /**
     * 从磁盘加载配置；文件不存在则写入默认配置并返回，解析损坏则回退默认配置（不抛异常）。
     *
     * @return 加载到的配置（或默认配置）
     */

    private AppConfig load() {

        Path path = Paths.get(this.configFilePath);

        if (Files.exists(path)) {

            try {

                return objectMapper.readValue(path.toFile(), AppConfig.class);

            } catch (IOException e) {

                // 损坏配置回退默认，避免启动失败

                return defaultConfig();

            }

        }

        AppConfig def = this.defaultConfig();

        try {

            saveConfig(def);

        } catch (IOException ignored) {

            // 忽略首次写入失败

        }

        return def;

    }


    /**
     * 构造默认配置：仅含一个默认 DeepSeek provider。
     *
     * @return 默认配置
     */

    private AppConfig defaultConfig() {

        AppConfig c = new AppConfig();

        c.setProviders(List.of(AppConfig.ProviderConfig.defaultDeepseek()));

        return c;

    }


    /**
     * 展开 ~ 为用户主目录。
     */

    public static String expandHome(String path) {

        if (path == null) {

            return path;

        }

        if (path.startsWith("~")) {

            String home = System.getProperty("user.home");

            return home + path.substring(1);

        }

        return path;

    }

}

