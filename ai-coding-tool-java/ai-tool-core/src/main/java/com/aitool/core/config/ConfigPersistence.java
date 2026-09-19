package com.aitool.core.config;

import com.aitool.core.security.SecurityManager;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 配置持久化 — 负责 ~/.ai-coding-tool/config.json 的读写与 API Key 加解密。
 *
 * <p>API Key 在落盘时由 {@link com.aitool.core.security.SecurityManager} 加密为
 * {@code iv:密文} 形式，加载时自动解密回明文；内存中始终以明文持有，便于即时使用。
 * 项目红线：绝不在日志/导出处落明文凭证。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class ConfigPersistence {

    /**
     * 配置目录：用户主目录下的 .ai-coding-tool
     */
    private static final Path CONFIG_DIR = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool");
    /**
     * 配置文件名：config.json
     */
    private static final Path CONFIG_FILE = CONFIG_DIR.resolve("config.json");
    /**
     * Jackson 序列化器
     */
    private final ObjectMapper objectMapper = new ObjectMapper();

    /**
     * 内存中的配置快照；首次 load() 后非空，save() 后更新为明文版本
     */
    private Map<String, Object> config;

    /**
     * 从 ~/.ai-coding-tool/config.json 加载配置（带内存缓存，重复调用不重复读盘）。
     *
     * <p>若文件存在则读取并自动解密所有 provider 的 apiKey；否则回退到 {@link #defaultConfig()}。</p>
     *
     * @return 配置映射（内存中的明文版本）
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> load() {
        if (this.config != null) return this.config;
        try {
            Files.createDirectories(CONFIG_DIR);
            if (Files.exists(CONFIG_FILE)) {
                this.config = objectMapper.readValue(CONFIG_FILE.toFile(), Map.class);
                // 解密所有 provider 的 apiKey：磁盘上是 "iv:密文"，解密后为明文供运行期使用
                Map<String, Object> providers = (Map<String, Object>) config.getOrDefault("providers", Map.of());
                for (var entry : providers.entrySet()) {
                    Map<String, Object> p = (Map<String, Object>) entry.getValue();
                    Object key = p.get("apiKey");
                    // 仅解密含 ":" 的已加密串（格式 iv:密文）；ollama 占位符与明文跳过，避免重复解密
                    if (key instanceof String s && !"ollama".equals(s) && s.contains(":")) {
                        try {
                            p.put("apiKey", SecurityManager.decryptApiKey(s));
                        } catch (Exception ignored) {
                        }
                    }
                }
            } else {
                this.config = defaultConfig();
            }
        } catch (IOException e) {
            this.config = defaultConfig();
        }
        return this.config;
    }

    /**
     * 保存配置到文件。
     *
     * <p>落盘前对 apiKey 加密，确保凭证不以明文存于磁盘；内存中 {@code this.config} 仍保留明文版本。</p>
     *
     * @param newConfig 待保存的配置映射（明文 apiKey）
     * @throws IOException 目录创建或写入失败时抛出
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
            // 仅加密真实明文密钥（ollama 占位 / 已含 ":" 的密文跳过），防止重复加密
            if (key instanceof String s && !"ollama".equals(s) && !s.contains(":")) {
                try {
                    p.put("apiKey", SecurityManager.encryptApiKey(s));
                } catch (Exception ignored) {
                }
            }
            encryptedProviders.put(entry.getKey(), p);
        }
        toSave.put("providers", encryptedProviders);
        objectMapper.writerWithDefaultPrettyPrinter().writeValue(CONFIG_FILE.toFile(), toSave);
        this.config = newConfig; // 内存中保持明文
    }

    /**
     * 获取当前激活的 provider 配置（按 activeProvider 键查找，缺省回退 deepseek）。
     *
     * @return 激活 provider 的配置映射；未配置时返回 {@link #defaultProvider()} 的副本
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> getActiveProvider() {
        Map<String, Object> cfg = load();
        String active = (String) cfg.getOrDefault("activeProvider", "deepseek");
        Map<String, Object> providers = (Map<String, Object>) cfg.getOrDefault("providers", Map.of());
        return (Map<String, Object>) providers.getOrDefault(active, defaultProvider());
    }

    /**
     * @return 配置文件 config.json 的绝对路径
     */
    public String getConfigPath() {
        return CONFIG_FILE.toString();
    }

    /**
     * 首次运行时的默认配置：内置 deepseek（云端）与 ollama（本地）两个 provider。
     */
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

    /**
     * 激活 provider 缺失时的兜底配置（与默认 deepseek 一致）。
     */
    private static Map<String, Object> defaultProvider() {
        return Map.of(
                "baseURL", "https://api.deepseek.com/v1",
                "apiKey", "",
                "model", "deepseek-chat",
                "description", "DeepSeek 云端模型"
        );
    }
}
