package com.aitool.cli;

import com.aitool.core.agent.*;
import com.aitool.core.llm.*;
import com.aitool.core.model.*;
import com.aitool.core.tools.*;
import com.aitool.core.config.ConfigPersistence;

import java.util.*;

/**
 * CLI 对话循环 -- Phase 2 Agent 模式。
 *
 * 集成 AgentLoopImpl，AI 可以自主调用工具：
 * - 读取/写入/编辑文件
 * - 搜索代码（grep/glob）
 * - 执行 Shell 命令
 *
 * 支持命令行切换模型：/model <provider> [model]
 */
public class ChatLoop {

    private AgentLoopImpl agent;
    private final Scanner scanner = new Scanner(System.in);
    private String currentProviderName;
    private String currentModel;
    private String currentApiKey;
    private String currentBaseURL;
    private final String workspacePath;
    private final ConfigPersistence configPersistence;

    public ChatLoop(LLMProvider provider, String model, String workspacePath,
                    String providerName, String apiKey, String baseURL,
                    ConfigPersistence configPersistence) {
        this.currentProviderName = providerName;
        this.currentModel = model;
        this.currentApiKey = apiKey;
        this.currentBaseURL = baseURL;
        this.workspacePath = workspacePath;
        this.configPersistence = configPersistence;
        this.agent = buildAgent(provider, model);
    }

    private AgentLoopImpl buildAgent(LLMProvider provider, String model) {
        ToolRegistry toolRegistry = new ToolRegistry();
        toolRegistry.registerAll(FileTools.createAll());
        toolRegistry.register(BashTool.create());
        toolRegistry.registerAll(SearchTools.createAll());
        toolRegistry.registerAll(GitTools.createAll());
        toolRegistry.registerAll(WebTools.createAll());
        return new AgentLoopImpl(provider, toolRegistry, model, 30, workspacePath);
    }

    private LLMProvider createProvider(String pn, String key, String model, String baseURL) {
        if (baseURL != null && !baseURL.isEmpty()) {
            return OpenAICompatibleProvider.custom(key, baseURL, model);
        }
        return switch (pn.toLowerCase()) {
            case "qwen" -> OpenAICompatibleProvider.qwen(key, model);
            case "deepseek" -> OpenAICompatibleProvider.deepseek(key, model);
            case "zhipu" -> OpenAICompatibleProvider.zhipu(key, model);
            case "moonshot" -> OpenAICompatibleProvider.moonshot(key, model);
            case "openai" -> OpenAICompatibleProvider.openai(key, model);
            case "ollama" -> OpenAICompatibleProvider.ollama(model);
            default -> OpenAICompatibleProvider.qwen(key, model);
        };
    }

    public void start() {
        System.out.println("AI Coding Tool (Java) - Phase 2 Agent 模式");
        System.out.println("Tools: read_file, write_file, edit_file, list_files, bash, grep, glob, git_status, git_diff, git_log, web_search, web_fetch");
        System.out.println("输入消息开始对话，输入 /exit 退出，输入 /clear 清空历史");
        System.out.println("/model <name> 切换模型  /models 列出可用模型");
        System.out.println();

        while (true) {
            System.out.print("\nYou > ");
            String input = scanner.nextLine().trim();

            if (input.isEmpty()) continue;
            if ("/exit".equals(input)) { System.out.println("再见！"); break; }
            if ("/clear".equals(input)) { agent.clearHistory(); System.out.println("对话历史已清空。"); continue; }

            if ("/models".equals(input)) {
                showModels();
                continue;
            }

            if (input.startsWith("/model")) {
                handleModelSwitch(input);
                continue;
            }

            System.out.print("\nAI  > ");

            agent.run(input, event -> {
                if (event instanceof TextEvent te) {
                    System.out.print(te.content());
                } else if (event instanceof ToolStartEvent ts) {
                    System.out.printf("\n  [工具] %s(%s)...", ts.toolName(), ts.params());
                } else if (event instanceof ToolEndEvent te) {
                    String preview = te.result().output();
                    if (preview.length() > 200) preview = preview.substring(0, 200) + "...";
                    System.out.print(te.result().success()
                            ? "\n  [完成] " + preview.split("\n")[0]
                            : "\n  [失败] " + (te.result().error() != null ? te.result().error() : "未知错误"));
                    System.out.print("\n\nAI  > ");
                } else if (event instanceof ErrorEvent ee) {
                    System.err.println("\n[错误] " + ee.message());
                }
            });

            System.out.println();
        }
        scanner.close();
    }

    private void showModels() {
        System.out.println("\n可用模型列表:");
        System.out.println("-".repeat(60));
        String[][] providers = OpenAICompatibleProvider.listProviders();
        for (String[] p : providers) {
            String marker = p[0].equals(currentProviderName) ? " *" : "  ";
            System.out.printf("%s %-12s %-20s %s%n", marker, p[0], p[1], p[3]);
        }
        System.out.println("-".repeat(60));
        System.out.println("* 表示当前使用的模型");
        System.out.println("切换模型: /model <标识> [模型名]");
    }

    private void handleModelSwitch(String input) {
        String[] parts = input.split("\\s+");
        if (parts.length < 2) {
            System.out.println("用法: /model <标识> [模型名]");
            System.out.println("示例: /model ollama qwen2.5:7b");
            System.out.println("使用 /models 查看所有可用模型标识");
            return;
        }
        String newProvider = parts[1];
        String newModel = parts.length > 2 ? parts[2] : null;
        try {
            currentProviderName = newProvider;
            if (newModel != null) currentModel = newModel;
            if ("ollama".equalsIgnoreCase(newProvider)) currentApiKey = "ollama";
            LLMProvider provider = createProvider(newProvider, currentApiKey, currentModel, currentBaseURL);
            agent = buildAgent(provider, currentModel);
            // 持久化到配置文件
            try {
                @SuppressWarnings("unchecked")
                Map<String, Object> cfg = configPersistence.load();
                cfg.put("activeProvider", newProvider);
                @SuppressWarnings("unchecked")
                Map<String, Object> providers = (Map<String, Object>) cfg.getOrDefault("providers", Map.of());
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("baseURL", currentBaseURL != null ? currentBaseURL : "");
                entry.put("apiKey", currentApiKey);
                entry.put("model", currentModel);
                providers.put(newProvider, entry);
                cfg.put("providers", providers);
                configPersistence.save(cfg);
            } catch (Exception ignored) { /* 持久化失败不影响切换 */ }
            System.out.println("已切换到: " + newProvider + " / " + currentModel + " (已保存)");
        } catch (Exception e) {
            System.out.println("切换失败: " + e.getMessage());
        }
    }
}
