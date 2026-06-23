package com.aitool.cli;

import com.aitool.core.llm.LLMProvider;
import com.aitool.core.llm.OpenAICompatibleProvider;
import picocli.CommandLine;
import picocli.CommandLine.Command;
import picocli.CommandLine.Option;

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

    @Option(names = {"-p", "--provider"}, description = "LLM 服务商: qwen, deepseek, zhipu", defaultValue = "qwen")
    private String providerName;

    @Option(names = {"-m", "--model"}, description = "模型名称（不传则使用服务商默认模型）")
    private String model;

    @Option(names = {"-k", "--key"}, description = "API Key（也可通过环境变量设置）")
    private String apiKey;

    @Option(names = {"--project"}, description = "项目路径（Phase 2 使用）", defaultValue = ".")
    private String projectPath;

    @Override
    public Integer call() {
        // 获取 API Key 的优先级：命令行 > 环境变量
        String key = resolveApiKey();

        if (key == null || key.isEmpty()) {
            System.err.println("错误：未找到 API Key。");
            System.err.println("请通过以下方式之一提供 API Key：");
            System.err.println("  1. 命令行参数: aitool chat -k sk-xxx");
            System.err.println("  2. 环境变量:   export QWEN_API_KEY=sk-xxx");
            System.err.println("  3. 环境变量:   export DEEPSEEK_API_KEY=sk-xxx");
            System.err.println();
            System.err.println("支持的国内服务商：");
            System.err.println("  通义千问: https://dashscope.aliyun.com/");
            System.err.println("  DeepSeek: https://platform.deepseek.com/");
            System.err.println("  智谱GLM:  https://open.bigmodel.cn/");
            return 1;
        }

        // 根据服务商名称创建对应的 Provider
        LLMProvider provider = switch (providerName.toLowerCase()) {
            case "qwen" -> OpenAICompatibleProvider.qwen(key, model);
            case "deepseek" -> OpenAICompatibleProvider.deepseek(key, model);
            case "zhipu" -> OpenAICompatibleProvider.zhipu(key, model);
            default -> {
                System.err.println("未知服务商: " + providerName);
                System.err.println("支持的服务商: qwen, deepseek, zhipu");
                yield null;
            }
        };

        if (provider == null) {
            return 1;
        }

        // 启动对话循环
        String effectiveModel = model != null ? model : getDefaultModel(providerName);
        ChatLoop chatLoop = new ChatLoop(provider, effectiveModel, projectPath);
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
            default -> "";
        };
    }

    /**
     * 获取服务商默认模型
     */
    private String getDefaultModel(String provider) {
        return switch (provider.toLowerCase()) {
            case "qwen" -> "qwen-plus";
            case "deepseek" -> "deepseek-chat";
            case "zhipu" -> "glm-4-flash";
            default -> "qwen-plus";
        };
    }

    public static void main(String[] args) {
        int exitCode = new CommandLine(new AIToolCLI()).execute(args);
        System.exit(exitCode);
    }
}
