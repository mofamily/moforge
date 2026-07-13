package com.aitool.cli;

import com.aitool.core.agent.*;
import com.aitool.core.llm.*;
import com.aitool.core.model.*;
import com.aitool.core.tools.*;
import com.aitool.core.config.ConfigPersistence;
import com.aitool.core.context.ProjectContextManager;
import com.aitool.core.context.ProjectContextManager.AitoolrcConfig;
import com.aitool.core.context.ProjectContextManager.RuleFileStatus;
import com.aitool.core.session.SessionManager;
import com.aitool.core.session.SessionManagerPlanRecorder;
import com.aitool.core.rag.RagService;

import org.jline.reader.*;
import org.jline.reader.impl.completer.*;
import org.jline.terminal.*;
import org.jline.utils.*;

import java.io.IOException;
import java.nio.file.*;
import java.util.*;

/**
 * CLI 对话循环 -- Phase 3 JLine3 增强版
 *
 * Phase 3 增强:
 * - JLine3 LineReader: 替代 Scanner，提供历史搜索 (Ctrl+R)、命令补全 (Tab)
 * - Ctrl+C 中断: 注册 signal handler，中断 Agent 运行
 * - 彩色输出: 使用 JLine AttributedStyle 或 ANSI 转义
 * - 历史持久化: 保存到 ~/.ai-coding-tool/history
 *
 * 命令补全:
 * - /help, /exit, /clear, /models, /model, /session
 */
public class ChatLoop {

    private AgentLoopImpl agent;
    private final String workspacePath;
    private final ConfigPersistence configPersistence;
    private final SessionManager sessionManager;
    private final LineReader reader;

    private String currentProviderName;
    private String currentModel;
    private String currentApiKey;
    private String currentBaseURL;

    private String currentSessionId;
    private String currentSessionName;

    /** SIGINT 中断标记 */
    private volatile boolean agentAborted = false;
    private volatile int sigintCount = 0;

    /** ANSI 颜色 */
    private static final String ANSI_RESET = "\u001b[0m";
    private static final String ANSI_GREEN = "\u001b[32m";
    private static final String ANSI_CYAN = "\u001b[36m";
    private static final String ANSI_YELLOW = "\u001b[33m";
    private static final String ANSI_RED = "\u001b[31m";
    private static final String ANSI_BLUE = "\u001b[34m";
    private static final String ANSI_GRAY = "\u001b[90m";
    private static final String ANSI_BOLD = "\u001b[1m";

    /** 命令候选列表 */
    private static final List<String> COMMANDS = List.of(
        "/help", "/exit", "/clear", "/models", "/model", "/session", "/rules"
    );

    /** 历史文件路径 */
    private static final Path HISTORY_FILE = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool", "history");

    public ChatLoop(LLMProvider provider, String model, String workspacePath,
                    String providerName, String apiKey, String baseURL,
                    ConfigPersistence configPersistence) throws IOException {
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

        // ---- JLine3 终端 + LineReader 初始化 ----
        Terminal terminal = TerminalBuilder.builder()
                .system(true)
                .build();

        this.reader = LineReaderBuilder.builder()
                .terminal(terminal)
                .completer(new CommandsCompleter())
                .variable(LineReader.HISTORY_FILE, HISTORY_FILE)
                .variable(LineReader.HISTORY_SIZE, 500)
                .option(LineReader.Option.CASE_INSENSITIVE, true)
                .build();

        // 注册 SIGINT handler (Ctrl+C)
        Thread sigintThread = new Thread(() -> {
            try {
                while (true) {
                    // 等待中断信号，由 JLine 处理
                    Thread.sleep(1000);
                }
            } catch (InterruptedException ignored) { }
        });
        sigintThread.setDaemon(true);
        sigintThread.start();

        // 注册 JLine 的 Ctrl+C 处理器
        terminal.handle(Terminal.Signal.INT, signal -> {
            sigintCount++;
            if (sigintCount == 1) {
                agentAborted = true;
                try {
                    reader.getTerminal().writer().println(
                            ANSI_YELLOW + "[中断] 正在停止 Agent... 再按一次 Ctrl+C 退出" + ANSI_RESET);
                    reader.getTerminal().writer().flush();
                } catch (Exception ignored) { }
            } else {
                try {
                    autoSave();
                    reader.getTerminal().writer().println(
                            ANSI_RED + "[退出]" + ANSI_RESET);
                    reader.getTerminal().writer().flush();
                } catch (Exception ignored) { }
                System.exit(0);
            }
            // 3秒后重置计数
            new Thread(() -> {
                try { Thread.sleep(3000); sigintCount = 0; }
                catch (InterruptedException ignored) { }
            }).start();
        });

        // 加载历史
        try {
            if (Files.exists(HISTORY_FILE)) {
                List<String> lines = Files.readAllLines(HISTORY_FILE);
                for (String line : lines) {
                    if (!line.isBlank()) reader.getHistory().add(line);
                }
            }
        } catch (IOException ignored) { }
    }

    private AgentLoopImpl buildAgent(LLMProvider provider, String model) {
        ToolRegistry toolRegistry = new ToolRegistry();
        toolRegistry.registerAll(FileTools.createAll());
        toolRegistry.register(BashTool.create());
        toolRegistry.registerAll(SearchTools.createAll());
        toolRegistry.registerAll(GitTools.createAll());
        toolRegistry.registerAll(WebTools.createAll());
        toolRegistry.registerAll(ProjectTools.createAll());
        toolRegistry.registerAll(GitExtendedTools.createAll());
        toolRegistry.registerAll(TaskTools.createAll());
        toolRegistry.registerAll(UtilityTools.createAll());
        AgentLoopImpl a = new AgentLoopImpl(provider, toolRegistry, model, 30, workspacePath);
        // G5: 真实 embedding + RAG（Ollama 无 embedding 端点时跳过）
        OpenAICompatibleEmbeddingProvider embedder =
                OpenAICompatibleEmbeddingProvider.create(currentProviderName, currentApiKey, model, currentBaseURL);
        if (embedder != null) {
            a.setRagService(new RagService(embedder));
        }
        // G7: 任务持久化
        a.setPlanRecorder(new SessionManagerPlanRecorder(sessionManager));
        a.setSessionId(currentSessionId);
        a.setConfirmationCallback((toolName, message) -> {
            reader.getTerminal().writer().print(
                    ANSI_YELLOW + "\n[需要确认] " + message + "\n输入 y 批准，其他任意键拒绝: " + ANSI_RESET);
            reader.getTerminal().writer().flush();
            try {
                String answer = reader.readLine("").trim().toLowerCase();
                return "y".equals(answer) || "yes".equals(answer);
            } catch (Exception e) {
                return false;
            }
        });
        return a;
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
            case "anthropic" -> new AnthropicProvider(key, model);
            default -> OpenAICompatibleProvider.qwen(key, model);
        };
    }

    public void start() throws IOException {
        var writer = reader.getTerminal().writer();

        writer.println(ANSI_BOLD + ANSI_BLUE + "AI Coding Tool (Java) - Phase 3 CLI" + ANSI_RESET);
        writer.println(ANSI_GRAY + "Session: " + currentSessionName + " (" + currentSessionId + ")" + ANSI_RESET);
        writer.println(ANSI_GRAY + "输入消息开始对话，" + ANSI_CYAN + "/help" + ANSI_GRAY + " 查看命令" + ANSI_RESET);
        if ((currentApiKey == null || currentApiKey.isEmpty()) && !"ollama".equalsIgnoreCase(currentProviderName)) {
            writer.println(ANSI_YELLOW + "提示: 未配置 API Key，使用 /model 命令配置后即可对话" + ANSI_RESET);
            writer.println(ANSI_GRAY + "  示例: /model deepseek deepseek-chat sk-xxx" + ANSI_RESET);
        }
        writer.println();
        writer.flush();

        while (true) {
            String input = reader.readLine(ANSI_GREEN + "\nYou > " + ANSI_RESET);

            if (input == null) break; // Ctrl+D
            String trimmed = input.trim();
            if (trimmed.isEmpty()) continue;

            // ---- 命令处理 ----
            if ("/exit".equals(trimmed)) {
                autoSave();
                writer.println(ANSI_GREEN + "会话已保存 (" + currentSessionId + ")。再见！" + ANSI_RESET);
                writer.flush();
                break;
            }

            if ("/help".equals(trimmed)) { showHelp(); continue; }
            if ("/clear".equals(trimmed)) {
                agent.clearHistory();
                writer.println(ANSI_GREEN + "对话历史已清空。" + ANSI_RESET);
                writer.flush();
                continue;
            }
            if ("/models".equals(trimmed)) { showModels(); continue; }
            if (trimmed.startsWith("/model")) { handleModelSwitch(trimmed); continue; }
            if (trimmed.startsWith("/session")) { handleSessionCommand(trimmed); continue; }
            if ("/rules".equals(trimmed)) { showRules(); continue; }

            // ---- Agent 对话 ----
            if ((currentApiKey == null || currentApiKey.isEmpty()) && !"ollama".equalsIgnoreCase(currentProviderName)) {
                writer.println(ANSI_YELLOW + "\n未配置 API Key，无法发送消息。" + ANSI_RESET);
                writer.println("请使用 /model 命令配置:");
                writer.println("  /model <服务商> <模型> <API Key>");
                writer.println("  示例: /model deepseek deepseek-chat sk-xxx");
                writer.println("  或设置环境变量后重新启动");
                writer.flush();
                continue;
            }

            agentAborted = false;

            writer.print(ANSI_BOLD + "\nAI  > " + ANSI_RESET);
            writer.flush();

            agent.run(input, event -> {
                try {
                    if (agentAborted) return;

                    if (event instanceof TextEvent te) {
                        writer.print(te.content());
                    } else if (event instanceof ToolStartEvent ts) {
                        writer.print(ANSI_BLUE + "\n  [工具] " + ANSI_RESET);
                        writer.print(ANSI_CYAN + ts.toolName() + ANSI_RESET);
                        writer.print(ANSI_GRAY + "(" + ts.params() + ")" + ANSI_RESET);
                    } else if (event instanceof ToolEndEvent te) {
                        String preview = te.result().output();
                        if (preview != null && preview.length() > 200)
                            preview = preview.substring(0, 200) + "...";
                        String status = te.result().success()
                                ? ANSI_GREEN + "[完成]" + ANSI_RESET
                                : ANSI_RED + "[失败]" + ANSI_RESET;
                        writer.print("\n  " + status + " " +
                                ANSI_GRAY + (preview != null ? preview.split("\n")[0] : "") + ANSI_RESET);
                        writer.print(ANSI_BOLD + "\n\nAI  > " + ANSI_RESET);
                    } else if (event instanceof ErrorEvent ee) {
                        writer.println(ANSI_RED + "\n[错误] " + ee.message() + ANSI_RESET);
                    }
                    writer.flush();
                } catch (Exception ignored) { }
            });

            if (agentAborted) {
                writer.print(ANSI_YELLOW + " [已中断]" + ANSI_RESET);
            }

            writer.println();
            writer.flush();
            autoSave();
        }

        reader.getTerminal().close();
    }

    // ---- 自动保存 ----
    private void autoSave() {
        try {
            List<Message> messages = agent.getMessages();
            if (!messages.isEmpty()) {
                sessionManager.saveSession(currentSessionId, currentSessionName,
                        messages, workspacePath, currentModel);
            }
        } catch (Exception ignored) { }
    }

    // ---- 帮助 ----
    private void showHelp() {
        var writer = reader.getTerminal().writer();
        writer.println(ANSI_BOLD + "\n可用命令:" + ANSI_RESET);
        String[][] cmds = {
            {"/exit", "退出并保存会话"},
            {"/clear", "清空当前会话历史"},
            {"/models", "列出所有可用模型"},
            {"/model <id> [model] [key]", "切换模型，可选传入 API Key"},
            {"/session", "列出所有会话"},
            {"/session new", "创建新会话"},
            {"/session <id>", "切换到指定会话"},
            {"/rules", "显示当前项目 .aitoolrc 规则"},
            {"/help", "显示此帮助"},
            {"Ctrl+C", "中断 Agent 运行"},
            {"Tab", "自动补全命令"},
            {"Ctrl+R", "搜索历史命令"},
        };
        for (String[] cmd : cmds) {
            writer.println(String.format("  %s%-20s%s %s%s%s",
                    ANSI_CYAN, cmd[0], ANSI_RESET,
                    ANSI_GRAY, cmd[1], ANSI_RESET));
        }
        writer.flush();
    }

    // ---- 模型列表 ----
    private void showModels() {
        var writer = reader.getTerminal().writer();
        writer.println(ANSI_BOLD + "\n可用模型列表:" + ANSI_RESET);
        writer.println(ANSI_GRAY + "-".repeat(65) + ANSI_RESET);
        String[][] providers = OpenAICompatibleProvider.listProviders();
        for (String[] p : providers) {
            String marker = p[0].equals(currentProviderName)
                    ? ANSI_GREEN + " *" + ANSI_RESET : "  ";
            writer.println(String.format("%s %-14s %-22s %s", marker, p[0], p[1], p[3]));
        }
        // Anthropic
        String marker = "anthropic".equals(currentProviderName)
                ? ANSI_GREEN + " *" + ANSI_RESET : "  ";
        writer.println(String.format("%s %-14s %-22s %s", marker, "anthropic",
                "Anthropic Claude", "claude-sonnet-4-20250514"));
        writer.println(ANSI_GRAY + "-".repeat(65) + ANSI_RESET);
        writer.println(ANSI_GREEN + "* " + ANSI_RESET + "当前使用的模型");
        writer.flush();
    }

    // ---- 模型切换 ----
    @SuppressWarnings("unchecked")
    private void handleModelSwitch(String input) {
        var writer = reader.getTerminal().writer();
        String[] parts = input.split("\\s+");
        if (parts.length < 2) {
            writer.println(ANSI_YELLOW + "用法: /model <服务商> [模型名] [API Key]" + ANSI_RESET);
            writer.println(ANSI_GRAY + "示例: /model deepseek" + ANSI_RESET);
            writer.println(ANSI_GRAY + "      /model deepseek deepseek-chat" + ANSI_RESET);
            writer.println(ANSI_GRAY + "      /model deepseek deepseek-chat sk-xxx" + ANSI_RESET);
            writer.println(ANSI_GRAY + "      /model ollama qwen2.5:7b" + ANSI_RESET);
            writer.flush();
            return;
        }
        try {
            autoSave();
            currentProviderName = parts[1];
            // Determine which parts are model name and which is API key
            boolean hasApiKey = false;
            for (int i = 2; i < parts.length; i++) {
                if (parts[i].length() > 50 || parts[i].startsWith("sk-") || parts[i].startsWith("fp_")
                        || parts[i].startsWith("glm-") || parts[i].startsWith("anthropic-")) {
                    currentApiKey = parts[i];
                    hasApiKey = true;
                } else {
                    currentModel = parts[i];
                }
            }
            if ("ollama".equalsIgnoreCase(parts[1])) currentApiKey = "ollama";

            LLMProvider provider = createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL);
            agent = buildAgent(provider, currentModel);

            try {
                Map<String, Object> cfg = configPersistence.load();
                cfg.put("activeProvider", parts[1]);
                Map<String, Object> provs = (Map<String, Object>)
                        cfg.getOrDefault("providers", new LinkedHashMap<>());
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("baseURL", currentBaseURL != null ? currentBaseURL : "");
                entry.put("apiKey", currentApiKey);
                entry.put("model", currentModel);
                provs.put(parts[1], entry);
                cfg.put("providers", provs);
                configPersistence.save(cfg);
            } catch (Exception ignored) { }

            writer.println(ANSI_GREEN + "已切换到: " + parts[1] + " / " + currentModel + " (已保存)" + ANSI_RESET);
        } catch (Exception e) {
            writer.println(ANSI_RED + "切换失败: " + e.getMessage() + ANSI_RESET);
        }
        writer.flush();
    }

    // ---- 会话管理 ----
    private void handleSessionCommand(String input) {
        var writer = reader.getTerminal().writer();
        String[] parts = input.split("\\s+");

        if (parts.length < 2 || "list".equals(parts[1])) {
            List<Map<String, Object>> sessions = sessionManager.listSessions();
            if (sessions.isEmpty()) {
                writer.println(ANSI_GRAY + "\n暂无保存的会话。" + ANSI_RESET);
            } else {
                writer.println(ANSI_BOLD + "\n已保存的会话:" + ANSI_RESET);
                writer.println(ANSI_GRAY + "-".repeat(75) + ANSI_RESET);
                for (Map<String, Object> s : sessions) {
                    String mark = s.get("id").equals(currentSessionId)
                            ? ANSI_GREEN + "*" + ANSI_RESET : " ";
                    String date = String.valueOf(s.get("updatedAt"));
                    if (date.length() > 16) date = date.substring(0, 16).replace("T", " ");
                    writer.println(String.format("%s %-20s %s%s%s  %-25s %3d msgs",
                            mark, s.get("id"),
                            ANSI_GRAY, date, ANSI_RESET,
                            String.valueOf(s.get("name")).length() > 25
                                    ? String.valueOf(s.get("name")).substring(0, 25)
                                    : s.get("name"),
                            s.get("messageCount")));
                }
                writer.println(ANSI_GRAY + "-".repeat(75) + ANSI_RESET);
                writer.println(ANSI_GREEN + "* " + ANSI_RESET + "当前会话");
            }
            writer.flush();
            return;
        }

        if ("new".equals(parts[1])) {
            autoSave();
            currentSessionId = sessionManager.generateId();
            currentSessionName = "Session " + new Date();
            LLMProvider provider = createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL);
            agent = buildAgent(provider, currentModel);
            writer.println(ANSI_GREEN + "已创建新会话: " + currentSessionId + ANSI_RESET);
            writer.flush();
            return;
        }

        Map<String, Object> meta = sessionManager.getSessionMeta(parts[1]);
        if (meta == null) {
            writer.println(ANSI_RED + "会话 " + parts[1] + " 不存在" + ANSI_RESET);
            writer.flush();
            return;
        }
        autoSave();
        currentSessionId = parts[1];
        currentSessionName = String.valueOf(meta.get("name"));
        LLMProvider provider = createProvider(currentProviderName, currentApiKey, currentModel, currentBaseURL);
        agent = buildAgent(provider, currentModel);
        writer.println(ANSI_GREEN + "已切换到: " + meta.get("name") + " ("
                + meta.get("messageCount") + " 条消息)" + ANSI_RESET);
        writer.flush();
    }

    // ---- 规则显示 ----
    private void showRules() {
        var writer = reader.getTerminal().writer();
        try {
            ProjectContextManager ctx = new ProjectContextManager(Path.of(workspacePath));
            writer.println(ANSI_BOLD + "\n项目规则文件:" + ANSI_RESET);
            for (RuleFileStatus f : ctx.listRuleFiles()) {
                String icon = f.exists ? ANSI_GREEN + "[存在]" + ANSI_RESET : ANSI_GRAY + "[不存在]" + ANSI_RESET;
                writer.println(String.format("  %s %s%-18s%s %s(%d bytes)%s",
                        icon, ANSI_CYAN, f.fileName, ANSI_RESET, ANSI_GRAY, f.size, ANSI_RESET));
            }
            AitoolrcConfig conf = ctx.loadAitoolrc();
            if (conf != null && conf.behavior != null && !conf.behavior.isEmpty()) {
                writer.println(ANSI_BOLD + "\n行为规则 (注入 System Prompt):" + ANSI_RESET);
                for (String line : conf.behavior.split("\n")) {
                    if (!line.trim().isEmpty()) {
                        writer.println("  " + ANSI_GRAY + "|" + ANSI_RESET + " " + line.trim());
                    }
                }
            }
            if (conf != null && conf.allowedCommands != null && !conf.allowedCommands.isEmpty()) {
                writer.println(ANSI_BOLD + "\n额外允许的命令: " + ANSI_RESET +
                        String.join(", ", conf.allowedCommands));
            }
            if (conf != null && conf.allowedPaths != null && !conf.allowedPaths.isEmpty()) {
                writer.println(ANSI_BOLD + "额外允许的路径: " + ANSI_RESET +
                        String.join(", ", conf.allowedPaths));
            }
            if (conf != null && conf.model != null && !conf.model.isEmpty()) {
                writer.println(ANSI_BOLD + "项目指定模型: " + ANSI_RESET + conf.model);
            }
            if (conf == null || ((conf.behavior == null || conf.behavior.isEmpty())
                    && (conf.allowedCommands == null || conf.allowedCommands.isEmpty())
                    && (conf.allowedPaths == null || conf.allowedPaths.isEmpty())
                    && (conf.model == null || conf.model.isEmpty()))) {
                writer.println(ANSI_GRAY + "\n(未检测到 .aitoolrc 配置，或规则为空)" + ANSI_RESET);
                writer.println(ANSI_GRAY + "在项目根目录创建 .aitoolrc 文件即可自定义 AI 规则。" + ANSI_RESET);
            }
        } catch (Exception e) {
            writer.println(ANSI_RED + "读取规则失败: " + e.getMessage() + ANSI_RESET);
        }
        writer.flush();
    }

    // ---- JLine 命令补全器 ----
    static class CommandsCompleter implements Completer {
        @Override
        public void complete(LineReader reader, ParsedLine line, List<Candidate> candidates) {
            String word = line.word().toLowerCase();
            for (String cmd : COMMANDS) {
                if (cmd.startsWith(word)) {
                    candidates.add(new Candidate(cmd));
                }
            }
        }
    }
}
