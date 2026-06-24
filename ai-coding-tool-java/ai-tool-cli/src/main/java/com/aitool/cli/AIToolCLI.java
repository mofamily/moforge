package com.aitool.cli;

import com.aitool.core.llm.LLMProvider;
import com.aitool.core.llm.OpenAICompatibleProvider;
import com.aitool.core.llm.AnthropicProvider;
import com.aitool.core.config.ConfigPersistence;
import picocli.CommandLine;
import picocli.CommandLine.Command;
import picocli.CommandLine.Option;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * AI 编程助手 CLI 入口。
 *
 * 支持的命令行参数：
 *   aitool chat                       启动交互式对话
 *   aitool chat -p qwen -m qwen-plus  指定服务商和模型
 *   aitool chat -k sk-xxx             通过命令行提供 API Key
 *
 * Phase 1: 纯文本对话
 * Phase 2-3: Agent 模式（工具调用）
 * Phase 4: 桌面应用 IPC 桥接
 */
@Command(
    name = "aitool",
    description = "AI 编程助手 - 命令行工具",
    version = "0.1.0",
    mixinStandardHelpOptions = true,
    subcommands = {}
)
public class AIToolCLI implements Callable<Integer> {

    @Option(names = {"-p", "--provider"}, description = "LLM 服务商: qwen, deepseek, zhipu, moonshot, openai, ollama, anthropic")
    private String providerName;

    @Option(names = {"-m", "--model"}, description = "模型名称（不传则使用服务商默认模型）")
    private String model;

    @Option(names = {"-k", "--key"}, description = "API Key（也可通过环境变量设置）")
    private String apiKey;

    @Option(names = {"--project"}, description = "项目路径（Phase 2 使用）", defaultValue = ".")
    private String projectPath;

    @Option(names = {"-b", "--base-url"}, description = "自定义 API 端点（覆盖预设 baseURL）")
    private String baseURL;

    @Override
    public Integer call() throws IOException {
        ConfigPersistence configPersistence = new ConfigPersistence();

        // 从配置文件加载（作为最低优先级兜底），读取 activeProvider + apiKey
        if (providerName == null) {
            try {
                Map<String, Object> cfg = configPersistence.load();
                providerName = (String) cfg.getOrDefault("activeProvider", "qwen");
            } catch (Exception e) {
                providerName = "qwen";
            }
        }
        if (model == null) {
            try {
                @SuppressWarnings("unchecked")
                Map<String, Object> providers = (Map<String, Object>) configPersistence.load()
                        .getOrDefault("providers", Map.of());
                @SuppressWarnings("unchecked")
                Map<String, Object> providerCfg = (Map<String, Object>) providers.getOrDefault(
                        providerName.toLowerCase(), Map.of());
                model = (String) providerCfg.getOrDefault("model", null);
            } catch (Exception ignored) { /* config not available */ }
        }
        if (apiKey == null) {
            try {
                Map<String, Object> active = configPersistence.getActiveProvider();
                apiKey = (String) active.getOrDefault("apiKey", null);
            } catch (Exception ignored) { /* config not available */ }
        }

        String key = resolveApiKey();

        // Ollama 模式：无需真实 API Key，用占位符
        boolean isOllama = "ollama".equalsIgnoreCase(providerName);

        if ((key == null || key.isEmpty()) && !isOllama) {
            System.err.println("错误：未找到 API Key。");
            System.err.println("请通过以下方式之一提供 API Key：");
            System.err.println("  1. 命令行参数: aitool chat -k sk-xxx");
            System.err.println("  2. 环境变量:   export QWEN_API_KEY=sk-xxx");
            System.err.println("  3. 配置文件:   " + configPersistence.getConfigPath());
            System.err.println();
            System.err.println("支持的国内服务商：");
            System.err.println("  通义千问: https://dashscope.aliyun.com/");
            System.err.println("  DeepSeek: https://platform.deepseek.com/");
            System.err.println("  智谱GLM:  https://open.bigmodel.cn/");
            System.err.println("  或使用本地 Ollama: aitool chat -p ollama -m qwen2.5:7b");
            return 1;
        }

        LLMProvider provider = null;
        String pn = providerName.toLowerCase();

        if ("anthropic".equals(pn)) {
            provider = new AnthropicProvider(key, model);
        } else if (baseURL != null && !baseURL.isEmpty()) {
            provider = OpenAICompatibleProvider.custom(key, baseURL, model);
        } else {
            provider = switch (pn) {
                case "qwen" -> OpenAICompatibleProvider.qwen(key, model);
                case "deepseek" -> OpenAICompatibleProvider.deepseek(key, model);
                case "zhipu" -> OpenAICompatibleProvider.zhipu(key, model);
                case "moonshot" -> OpenAICompatibleProvider.moonshot(key, model);
                case "openai" -> OpenAICompatibleProvider.openai(key, model);
                case "ollama" -> OpenAICompatibleProvider.ollama(model);
                default -> {
                    System.err.println("未知服务商: " + providerName);
                    System.err.println("支持的服务商: qwen, deepseek, zhipu, moonshot, openai, ollama, anthropic");
                    yield null;
                }
            };
        }

        if (provider == null) {
            return 1;
        }

        String effectiveModel = model != null ? model : getDefaultModel(pn);
        ChatLoop chatLoop = new ChatLoop(provider, effectiveModel, projectPath, pn, key, baseURL, configPersistence);
        chatLoop.start();

        return 0;
    }

    /**
     * 解析 API Key。
     *
     * 优先级：
     * 1. 命令行参数 --key
     * 2. 环境变量（根据服务商不同查找不同的环境变量）
     * 3. 自动检测（fromEnv）
     */
    private String resolveApiKey() {
        if (apiKey != null && !apiKey.isEmpty()) {
            return apiKey;
        }
        return switch (providerName.toLowerCase()) {
            case "qwen" -> System.getenv().getOrDefault("QWEN_API_KEY",
                    System.getenv().getOrDefault("DASHSCOPE_API_KEY", ""));
            case "deepseek" -> System.getenv().getOrDefault("DEEPSEEK_API_KEY", "");
            case "zhipu" -> System.getenv().getOrDefault("ZHIPU_API_KEY", "");
            case "moonshot" -> System.getenv().getOrDefault("MOONSHOT_API_KEY", "");
            case "openai" -> System.getenv().getOrDefault("OPENAI_API_KEY", "");
            case "ollama" -> "ollama";
            case "anthropic" -> System.getenv().getOrDefault("ANTHROPIC_API_KEY", "");
            default -> "";
        };
    }

    private String getDefaultModel(String provider) {
        return switch (provider.toLowerCase()) {
            case "qwen" -> "qwen-plus";
            case "deepseek" -> "deepseek-chat";
            case "zhipu" -> "glm-4-flash";
            case "moonshot" -> "moonshot-v1-8k";
            case "openai" -> "gpt-4o-mini";
            case "ollama" -> "qwen2.5:7b";
            case "anthropic" -> "claude-sonnet-4-20250514";
            default -> "qwen-plus";
        };
    }

    public static void main(String[] args) {
        int exitCode = new CommandLine(new AIToolCLI()).execute(args);
        System.exit(exitCode);
    }
}
