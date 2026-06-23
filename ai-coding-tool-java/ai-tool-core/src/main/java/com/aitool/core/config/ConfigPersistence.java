package com.aitool.core.config;

import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.*;
import java.nio.file.*;
import java.util.*;

public class ConfigPersistence {

    private static final Path CONFIG_DIR = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool");
    private static final Path CONFIG_FILE = CONFIG_DIR.resolve("config.json");
    private final ObjectMapper objectMapper = new ObjectMapper();

    private Map<String, Object> config;

    /**
     * 从 ~/.ai-coding-tool/config.json 加载配置。
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> load() {
        if (config != null) return config;
        try {
            Files.createDirectories(CONFIG_DIR);
            if (Files.exists(CONFIG_FILE)) {
                config = objectMapper.readValue(CONFIG_FILE.toFile(), Map.class);
            } else {
                config = defaultConfig();
            }
        } catch (IOException e) {
            config = defaultConfig();
        }
        return config;
    }

    /**
     * 保存配置到文件。
     */
    public void save(Map<String, Object> newConfig) throws IOException {
        Files.createDirectories(CONFIG_DIR);
        objectMapper.writerWithDefaultPrettyPrinter().writeValue(CONFIG_FILE.toFile(), newConfig);
        this.config = newConfig;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> getActiveProvider() {
        Map<String, Object> cfg = load();
        String active = (String) cfg.getOrDefault("activeProvider", "deepseek");
        Map<String, Object> providers = (Map<String, Object>) cfg.getOrDefault("providers", Map.of());
        return (Map<String, Object>) providers.getOrDefault(active, defaultProvider());
    }

    public String getConfigPath() {
        return CONFIG_FILE.toString();
    }

    private static Map<String, Object> defaultConfig() {
        Map<String, Object> cfg = new LinkedHashMap<>();
        cfg.put("activeProvider", "deepseek");

        Map<String, Object> providers = new LinkedHashMap<>();
        providers.put("deepseek", Map.of(
            "baseURL", "https://api.deepseek.com/v1",
            "apiKey", "",
            "model", "deepseek-chat",
            "description", "DeepSeek 云端模型"
        ));
        providers.put("ollama", Map.of(
            "baseURL", "http://localhost:11434/v1",
            "apiKey", "ollama",
            "model", "qwen2.5:7b",
            "description", "本地 Ollama 模型"
        ));

        cfg.put("providers", providers);
        return cfg;
    }

    private static Map<String, Object> defaultProvider() {
        return Map.of(
            "baseURL", "https://api.deepseek.com/v1",
            "apiKey", "",
            "model", "deepseek-chat",
            "description", "DeepSeek 云端模型"
        );
    }
}
