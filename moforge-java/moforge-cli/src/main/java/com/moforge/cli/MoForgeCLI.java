package com.moforge.cli;

import com.moforge.core.config.ConfigPersistence;
import com.moforge.core.llm.AnthropicProvider;
import com.moforge.core.llm.LLMProvider;
import com.moforge.core.llm.OpenAICompatibleProvider;
import picocli.CommandLine;
import picocli.CommandLine.Command;
import picocli.CommandLine.Option;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * AI 编程助手 CLI 入口。
 * <p>
 * 支持的命令行参数：
 * moforge chat                       启动交互式对话
 * moforge chat -p qwen -m qwen-plus  指定服务商和模型
 * moforge chat -k sk-xxx             通过命令行提供 API Key
 * <p>
 * Phase 1: 纯文本对话
 * Phase 2-3: Agent 模式（工具调用）
 * Phase 4: 桌面应用 IPC 桥接
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@Command(
        name = "moforge",
        description = "AI 编程助手 - 命令行工具",
        version = "0.1.0",
        mixinStandardHelpOptions = true,
        subcommands = {}
)

public class MoForgeCLI implements Callable<Integer> {

    /**
     * 服务商名称（命令行选项，覆盖配置文件）
     */
    @Option(names = {"-p", "--provider"}, description = "LLM 服务商: qwen, deepseek, zhipu, moonshot, openai, ollama, anthropic")
    private String providerName;

    /**
     * 模型名称（不传则使用服务商默认值）
     */
    @Option(names = {"-m", "--model"}, description = "模型名称（不传则使用服务商默认模型）")
    private String model;

    /**
     * API Key（命令行传入优先级最高）
     */
    @Option(names = {"-k", "--key"}, description = "API Key（也可通过环境变量设置）")
    private String apiKey;

    /**
     * 项目根路径（默认当前目录）
     */
    @Option(names = {"--project"}, description = "项目路径（Phase 2 使用）", defaultValue = ".")
    private String projectPath;

    /**
     * 自定义 API 端点（覆盖服务商预设 baseURL）
     */
    @Option(names = {"-b", "--base-url"}, description = "自定义 API 端点（覆盖预设 baseURL）")
    private String baseURL;

    /**
     * picocli 入口：解析配置与命令行参数，构造 LLM 服务商并启动交互式对话循环。
     *
     * <p>按优先级合并 API Key 与模型：命令行参数 > 环境变量/配置文件；Ollama 模式下
     * 无需真实 Key。服务商无法识别时打印提示并返回退出码 1。解析完成后创建
     * {@link ChatLoop} 并进入主循环。</p>
     *
     * @return 退出码：0 成功启动并完成对话，1 服务商解析失败
     * @throws IOException 读取配置文件或启动终端失败时抛出
     */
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
            System.out.println("提示：未找到 API Key。");
            System.out.println("你可以先进入应用，然后使用 /model 命令配置 API Key。");
            System.out.println("配置方式：");
            System.out.println("  1. 命令行参数: moforge chat -k sk-xxx");
            System.out.println("  2. 环境变量:   export QWEN_API_KEY=sk-xxx");
            System.out.println("  3. 配置文件:   " + configPersistence.getConfigPath());
            System.out.println("  4. 应用内命令: /model <服务商> <模型> <API Key>");
            System.out.println();
            System.out.println("支持的服务商: qwen, deepseek, zhipu, moonshot, openai, anthropic, ollama");
            System.out.println();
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
     * <p>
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

    /**
     * 返回指定服务商的默认模型名称（当命令行与配置文件均未显式指定模型时使用）。
     *
     * @param provider 服务商标识（不区分大小写）
     * @return 该服务商对应的默认模型字符串
     */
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

    /**
     * 程序主入口：交由 picocli 解析参数并执行 {@link #call()}，再以返回的退出码结束 JVM。
     *
     * @param args 命令行参数
     */
    public static void main(String[] args) {
        int exitCode = new CommandLine(new MoForgeCLI()).execute(args);
        System.exit(exitCode);
    }
}
