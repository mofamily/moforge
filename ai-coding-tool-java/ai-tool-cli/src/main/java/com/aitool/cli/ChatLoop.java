package com.aitool.cli;

import com.aitool.core.agent.*;
import com.aitool.core.llm.*;
import com.aitool.core.model.*;
import com.aitool.core.tools.*;
import com.aitool.core.config.ConfigPersistence;
import com.aitool.core.session.SessionManager;

import java.util.*;

/**
 * CLI 对话循环 -- Phase 2 Agent 模式。
 *
 * Phase 2.5: 集成 SQLite 会话持久化 + 多会话切换 + 删除确认。
 *
 * 集成 AgentLoopImpl，AI 可以自主调用工具:
 * - 读取/写入/编辑/删除文件
 * - 搜索代码 (grep/glob)
 * - 执行 Shell 命令
 * - Git 操作 (status/diff/log/commit)
 * - Web 搜索/抓取
 *
 * 支持命令行:
 * - /model <provider> [model] -- 切换模型
 * - /models                  -- 列出可用模型
 * - /session                 -- 列出所有会话
 * - /session new             -- 创建新会话
 * - /session <id>            -- 切换到指定会话
 * - /clear                   -- 清空当前会话
 * - /help                    -- 帮助
 * - /exit                    -- 退出并保存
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
    private final SessionManager sessionManager;

    // 当前会话状态
    private String currentSessionId;
    private String currentSessionName;

    public ChatLoop(LLMProvider provider, String model, String workspacePath,
                    String providerName, String apiKey, String baseURL,
                    ConfigPersistence configPersistence) {
        this.currentProviderName = providerName;
        this.currentModel = model;
        this.currentApiKey = apiKey;
        this.currentBaseURL = baseURL;
        this.workspacePath = workspacePath;
        this.configPersistence = configPersistence;
        this.sessionManager = new SessionManager();
        this.currentSessionId = sessionManager.generateId();
        this.currentSessionName = "Session " + new Date();
        this.agent = buildAgent(provider, model);
    }

    private AgentLoopImpl buildAgent(LLMProvider provider, String model) {
        ToolRegistry toolRegistry = new ToolRegistry();
        toolRegistry.registerAll(FileTools.createAll());
        toolRegistry.register(BashTool.create());
        toolRegistry.registerAll(SearchTools.createAll());
        toolRegistry.registerAll(GitTools.createAll());
        toolRegistry.registerAll(WebTools.createAll());
        AgentLoopImpl agent = new AgentLoopImpl(provider, toolRegistry, model, 30, workspacePath);
        // 设置危险操作确认回调
        agent.setConfirmationCallback((toolName, message) -> {
            System.out.print("\n[需要确认] " + message + "\n输入 y 批准，其他任意键拒绝: ");
            String answer = scanner.nextLine().trim().toLowerCase();
            return "y".equals(answer) || "yes".equals(answer);
        });
        return agent;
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
        System.out.println("Session: " + currentSessionName + " (" + currentSessionId + ")");
        System.out.println("Tools: read_file, write_file, edit_file, delete_file, list_files, bash, grep, glob, git_*, web_search, web_fetch");
        System.out.println("输入消息开始对话，/help 查看所有命令");
        System.out.println();

        while (true) {
            System.out.print("\nYou > ");
            String input = scanner.nextLine().trim();

            if (input.isEmpty()) continue;
            if ("/exit".equals(input)) {
                autoSave();
                System.out.println("会话已保存 (" + currentSessionId + ")。再见！");
                break;
            }
            if ("/help".equals(input)) { showHelp(); continue; }
            if ("/clear".equals(input)) { agent.clearHistory(); System.out.println("对话历史已清空。"); continue; }
            if ("/models".equals(input)) { showModels(); continue; }
            if (input.startsWith("/model")) { handleModelSwitch(input); continue; }
            if (input.startsWith("/session")) { handleSessionCommand(input); continue; }

            // ---- 执行 Agent 对话 ----
            System.out.print("\nAI  > ");

            agent.run(input, event -> {
                if (event instanceof TextEvent te) {
                    System.out.print(te.content());
                } else if (event instanceof ToolStartEvent ts) {
                    System.out.printf("\n  [工具] %s(%s)...", ts.toolName(), ts.params());
                } else if (event instanceof ToolEndEvent te) {
                    String preview = te.result().output();
                    if (preview != null && preview.length() > 200) preview = preview.substring(0, 200) + "...";
                    System.out.print(te.result().success()
                            ? "\n  [完成] " + (preview != null ? preview.split("\n")[0] : "")
                            : "\n  [失败] " + (te.result().error() != null ? te.result().error() : "未知错误"));
                    System.out.print("\n\nAI  > ");
                } else if (event instanceof ErrorEvent ee) {
                    System.err.println("\n[错误] " + ee.message());
                }
            });

            System.out.println();
            autoSave(); // 每轮对话后自动保存
        }
        scanner.close();
    }

    // ---- 自动保存当前会话 ----
    private void autoSave() {
        try {
            List<Message> messages = agent.getMessages();
            if (!messages.isEmpty()) {
                sessionManager.saveSession(currentSessionId, currentSessionName,
                        messages, workspacePath, currentModel);
            }
        } catch (Exception ignored) { /* 静默忽略保存失败 */ }
    }

    // ---- 帮助命令 ----
    private void showHelp() {
        System.out.println("\n可用命令:");
        System.out.println("  /exit          退出程序");
        System.out.println("  /clear         清空当前会话历史");
        System.out.println("  /models        列出所有可用模型");
        System.out.println("  /model <id>    切换模型");
        System.out.println("  /session       列出所有会话");
        System.out.println("  /session new   创建新会话");
        System.out.println("  /session <id>  切换到指定会话");
        System.out.println("  /help          显示此帮助");
    }

    // ---- 会话管理命令 ----
    private void handleSessionCommand(String input) {
        String[] parts = input.split("\\s+");

        if (parts.length < 2 || "list".equals(parts[1])) {
            // 列出所有会话
            List<Map<String, Object>> sessions = sessionManager.listSessions();
            if (sessions.isEmpty()) {
                System.out.println("\n暂无保存的会话。");
            } else {
                System.out.println("\n已保存的会话:");
                System.out.println("-".repeat(70));
                for (Map<String, Object> s : sessions) {
                    String marker = s.get("id").equals(currentSessionId) ? "*" : " ";
                    String date = String.valueOf(s.get("updatedAt"));
                    if (date.length() > 16) date = date.substring(0, 16).replace("T", " ");
                    System.out.printf("%s %-20s %s  %-25s %3d msgs%n",
                            marker,
                            s.get("id"),
                            date,
                            String.valueOf(s.get("name")).length() > 25
                                    ? String.valueOf(s.get("name")).substring(0, 25)
                                    : s.get("name"),
                            s.get("messageCount"));
                }
                System.out.println("-".repeat(70));
                System.out.println("* 当前会话");
                System.out.println("切换: /session <id>    新建: /session new");
            }
            return;
        }

        if ("new".equals(parts[1])) {
            // 创建新会话
            autoSave();
            currentSessionId = sessionManager.generateId();
            currentSessionName = "Session " + new Date();
            agent = buildAgent(
                    createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL),
                    currentModel);
            System.out.println("已创建新会话: " + currentSessionId);
            return;
        }

        // 切换到指定会话
        switchSession(parts[1]);
    }

    private void switchSession(String id) {
        try {
            Map<String, Object> meta = sessionManager.getSessionMeta(id);
            if (meta == null) {
                System.out.println("会话 " + id + " 不存在");
                return;
            }
            autoSave();
            List<Message> messages = sessionManager.loadSession(id);
            currentSessionId = id;
            currentSessionName = String.valueOf(meta.get("name"));
            agent = buildAgent(
                    createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL),
                    currentModel);
            System.out.println("已切换到: " + meta.get("name") + " (" + meta.get("messageCount") + " 条消息)");
        } catch (Exception e) {
            System.out.println("切换失败: " + e.getMessage());
        }
    }

    // ---- 模型管理 ----
    private void showModels() {
        System.out.println("\n可用模型列表:");
        System.out.println("-".repeat(60));
        String[][] providers = OpenAICompatibleProvider.listProviders();
        for (String[] p : providers) {
            String marker = p[0].equals(currentProviderName) ? " *" : "  ";
            System.out.printf("%s %-12s %-20s %s%n", marker, p[0], p[1], p[3]);
        }
        // 添加 Anthropic
        String am = "anthropic".equals(currentProviderName) ? " *" : "  ";
        System.out.printf("%s %-12s %-20s %s%n", am, "anthropic", "Anthropic Claude", "claude-sonnet-4-20250514");
        System.out.println("-".repeat(60));
        System.out.println("* 表示当前使用的模型");
        System.out.println("切换模型: /model <标识> [模型名]");
    }

    @SuppressWarnings("unchecked")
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
            autoSave();
            currentProviderName = newProvider;
            if (newModel != null) currentModel = newModel;
            if ("ollama".equalsIgnoreCase(newProvider)) currentApiKey = "ollama";
            LLMProvider provider = createProvider(newProvider, currentApiKey, currentModel, currentBaseURL);
            agent = buildAgent(provider, currentModel);
            // 持久化到配置文件
            try {
                Map<String, Object> cfg = configPersistence.load();
                cfg.put("activeProvider", newProvider);
                Map<String, Object> providers = (Map<String, Object>) cfg.getOrDefault("providers", new LinkedHashMap<>());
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
