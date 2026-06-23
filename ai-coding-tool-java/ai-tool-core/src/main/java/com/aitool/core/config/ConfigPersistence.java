package com.aitool.core.config;

import com.aitool.core.security.SecurityManager;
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
                // 解密所有 provider 的 apiKey
                Map<String, Object> providers = (Map<String, Object>) config.getOrDefault("providers", Map.of());
                for (var entry : providers.entrySet()) {
                    Map<String, Object> p = (Map<String, Object>) entry.getValue();
                    Object key = p.get("apiKey");
                    if (key instanceof String s && !"ollama".equals(s) && s.contains(":")) {
                        try { p.put("apiKey", SecurityManager.decryptApiKey(s)); } catch (Exception ignored) { }
                    }
                }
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
        // 加密所有非 ollama 的 apiKey
        Map<String, Object> toSave = new LinkedHashMap<>(newConfig);
        @SuppressWarnings("unchecked")
        Map<String, Object> providers = (Map<String, Object>) toSave.getOrDefault("providers", Map.of());
        Map<String, Object> encryptedProviders = new LinkedHashMap<>();
        for (var entry : providers.entrySet()) {
            Map<String, Object> p = new LinkedHashMap<>((Map<String, Object>) entry.getValue());
            Object key = p.get("apiKey");
            if (key instanceof String s && !"ollama".equals(s) && !s.contains(":")) {
                try { p.put("apiKey", SecurityManager.encryptApiKey(s)); } catch (Exception ignored) { }
            }
            encryptedProviders.put(entry.getKey(), p);
        }
        toSave.put("providers", encryptedProviders);
        objectMapper.writerWithDefaultPrettyPrinter().writeValue(CONFIG_FILE.toFile(), toSave);
        this.config = newConfig; // 内存中保持明文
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
