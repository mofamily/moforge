package com.aitool.cli;

import com.aitool.core.agent.*;
import com.aitool.core.config.ConfigPersistence;
import com.aitool.core.context.ProjectContextManager;
import com.aitool.core.context.ProjectContextManager.AitoolrcConfig;
import com.aitool.core.context.ProjectContextManager.RuleFileStatus;
import com.aitool.core.llm.AnthropicProvider;
import com.aitool.core.llm.LLMProvider;
import com.aitool.core.llm.OpenAICompatibleEmbeddingProvider;
import com.aitool.core.llm.OpenAICompatibleProvider;
import com.aitool.core.model.Message;
import com.aitool.core.rag.RagService;
import com.aitool.core.session.SessionManager;
import com.aitool.core.session.SessionManagerPlanRecorder;
import com.aitool.core.tools.*;
import org.jline.reader.*;
import org.jline.terminal.Terminal;
import org.jline.terminal.TerminalBuilder;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * CLI 对话循环 -- Phase 3 JLine3 增强版
 * <p>
 * Phase 3 增强:
 * - JLine3 LineReader: 替代 Scanner，提供历史搜索 (Ctrl+R)、命令补全 (Tab)
 * - Ctrl+C 中断: 注册 signal handler，中断 Agent 运行
 * - 彩色输出: 使用 JLine AttributedStyle 或 ANSI 转义
 * - 历史持久化: 保存到 ~/.ai-coding-tool/history
 * <p>
 * 命令补全:
 * - /help, /exit, /clear, /models, /model, /session
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:56
 * @Version: 1.0
 */
public class ChatLoop {

    /**
     * 当前 Agent 循环实例（切换模型 / 会话时会被重建）
     */
    private AgentLoopImpl agent;
    /**
     * Agent 操作的文件根目录（来自 --project，默认当前目录）
     */
    private final String workspacePath;
    /**
     * 配置持久化，用于 /model 切换后落盘 activeProvider
     */
    private final ConfigPersistence configPersistence;
    /**
     * 会话管理器，负责会话的保存、加载与列表
     */
    private final SessionManager sessionManager;
    /**
     * JLine3 行读取器：提供命令历史、Tab 补全与终端控制
     */
    private final LineReader reader;

    /**
     * 当前服务商名称（如 qwen / deepseek，用于重建 Agent 与列表高亮）
     */
    private String currentProviderName;
    /**
     * 当前模型名称
     */
    private String currentModel;
    /**
     * 当前 API Key（Ollama 模式下为占位 "ollama"）
     */
    private String currentApiKey;
    /**
     * 自定义 API 端点（可为空，空则回退服务商预设 baseURL）
     */
    private String currentBaseURL;

    /**
     * 当前会话的唯一 ID（保存/切换会话时使用）
     */
    private String currentSessionId;
    /**
     * 当前会话的展示名（如 "Session <时间>"）
     */
    private String currentSessionName;

    /**
     * SIGINT 中断标记
     */
    private volatile boolean agentAborted = false;
    private volatile int sigintCount = 0;

    /**
     * ANSI 颜色
     */
    private static final String ANSI_RESET = "\u001b[0m";
    private static final String ANSI_GREEN = "\u001b[32m";
    private static final String ANSI_CYAN = "\u001b[36m";
    private static final String ANSI_YELLOW = "\u001b[33m";
    private static final String ANSI_RED = "\u001b[31m";
    private static final String ANSI_BLUE = "\u001b[34m";
    private static final String ANSI_GRAY = "\u001b[90m";
    private static final String ANSI_BOLD = "\u001b[1m";

    /**
     * 命令候选列表
     */
    private static final List<String> COMMANDS = List.of(
            "/help", "/exit", "/clear", "/models", "/model", "/session", "/rules"
    );

    /**
     * 历史文件路径
     */
    private static final Path HISTORY_FILE = Path.of(
            System.getProperty("user.home"), ".ai-coding-tool", "history");

    /**
     * 构建对话循环：初始化会话状态、构建 Agent、配置 JLine3 终端与补全器，
     * 注册 Ctrl+C 中断处理器并加载历史记录。
     *
     * @param provider          已解析的 LLM 服务商封装
     * @param model             当前模型名称
     * @param workspacePath     工作区根路径
     * @param providerName      服务商标识（用于 embedding/RAG 与列表高亮）
     * @param apiKey            当前 API Key
     * @param baseURL           自定义端点（可为空）
     * @param configPersistence 配置持久化实例
     * @throws IOException 终端或历史文件初始化失败时抛出
     */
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
            } catch (InterruptedException ignored) {
            }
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
                } catch (Exception ignored) {
                }
            } else {
                try {
                    autoSave();
                    reader.getTerminal().writer().println(
                            ANSI_RED + "[退出]" + ANSI_RESET);
                    reader.getTerminal().writer().flush();
                } catch (Exception ignored) {
                }
                System.exit(0);
            }
            // 3秒后重置计数
            new Thread(() -> {
                try {
                    Thread.sleep(3000);
                    sigintCount = 0;
                } catch (InterruptedException ignored) {
                }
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
        } catch (IOException ignored) {
        }
    }

    /**
     * 构建 AgentLoopImpl 并接线工具集、RAG（G5）与任务持久化（G7），
     * 以及交互式确认回调。
     *
     * <p>确认回调会阻塞等待用户在终端输入 y/yes 以批准工具调用；Ollama 无 embedding
     * 端点时 embedder 工厂返回 null，自动跳过 RAG。</p>
     *
     * @param provider LLM 服务商封装
     * @param model    模型名称
     * @return 配置完成的 AgentLoopImpl 实例
     */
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
        AgentLoopImpl a = new AgentLoopImpl(provider, toolRegistry, model, 30, this.workspacePath);
        // G5: 真实 embedding + RAG（Ollama 无 embedding 端点时跳过）
        OpenAICompatibleEmbeddingProvider embedder =
                OpenAICompatibleEmbeddingProvider.create(this.currentProviderName, this.currentApiKey, model, this.currentBaseURL);
        if (embedder != null) {
            a.setRagService(new RagService(embedder));
        }
        // G7: 任务持久化
        a.setPlanRecorder(new SessionManagerPlanRecorder(this.sessionManager));
        a.setSessionId(this.currentSessionId);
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

    /**
     * 按服务商标识构造对应的 LLM 服务商封装（CLI 内部切换模型/会话时复用）。
     *
     * @param pn      服务商标识（不区分大小写）
     * @param key     API Key
     * @param model   模型名称
     * @param baseURL 自定义端点（非空时优先走 OpenAI 兼容自定义端点）
     * @return 构造好的 LLMProvider；未知服务商回退到 qwen
     */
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

    /**
     * 进入交互式对话主循环：打印欢迎信息后逐行读取用户输入。
     *
     * <p>每行输入先按斜杠命令（/exit、/help、/clear、/models、/model、/session、/rules）
     * 分发；非命令则作为用户消息交给 Agent 运行，并实时把文本/工具/错误事件渲染到终端。
     * 一轮结束后自动保存会话。Ctrl+D 退出循环，Ctrl+C 触发中断（见构造器注册的处理器）。</p>
     *
     * @throws IOException 终端读取失败时抛出
     */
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

            if ("/help".equals(trimmed)) {
                showHelp();
                continue;
            }
            if ("/clear".equals(trimmed)) {
                agent.clearHistory();
                writer.println(ANSI_GREEN + "对话历史已清空。" + ANSI_RESET);
                writer.flush();
                continue;
            }
            if ("/models".equals(trimmed)) {
                showModels();
                continue;
            }
            if (trimmed.startsWith("/model")) {
                handleModelSwitch(trimmed);
                continue;
            }
            if (trimmed.startsWith("/session")) {
                handleSessionCommand(trimmed);
                continue;
            }
            if ("/rules".equals(trimmed)) {
                showRules();
                continue;
            }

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

            // 一轮开始时清除中断标记，使本次 Agent 运行可被 Ctrl+C 打断
            agentAborted = false;

            writer.print(ANSI_BOLD + "\nAI  > " + ANSI_RESET);
            writer.flush();

            agent.run(input, event -> {
                try {
                    // 收到中断信号后直接丢弃后续事件，避免向已取消的轮次继续渲染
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
                } catch (Exception ignored) {
                }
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

    /**
     * 自动保存：把当前 Agent 的消息列表写入会话存储（退出/切换前调用，避免丢失对话）。
     * 读取或写入失败仅静默忽略。
     */
    private void autoSave() {
        try {
            List<Message> messages = agent.getMessages();
            if (!messages.isEmpty()) {
                sessionManager.saveSession(this.currentSessionId, this.currentSessionName,
                        messages, this.workspacePath, this.currentModel);
            }
        } catch (Exception ignored) {
        }
    }

    /**
     * 打印帮助信息：列出全部斜杠命令及 Ctrl+C / Tab / Ctrl+R 等终端快捷键。
     */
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

    /**
     * 打印模型列表：枚举各 OpenAI 兼容服务商及 Anthropic，并高亮当前使用的服务商。
     */
    private void showModels() {
        var writer = reader.getTerminal().writer();
        writer.println(ANSI_BOLD + "\n可用模型列表:" + ANSI_RESET);
        writer.println(ANSI_GRAY + "-".repeat(65) + ANSI_RESET);
        String[][] providers = OpenAICompatibleProvider.listProviders();
        for (String[] p : providers) {
            String marker = p[0].equals(this.currentProviderName)
                    ? ANSI_GREEN + " *" + ANSI_RESET : "  ";
            writer.println(String.format("%s %-14s %-22s %s", marker, p[0], p[1], p[3]));
        }
        // Anthropic
        String marker = "anthropic".equals(this.currentProviderName)
                ? ANSI_GREEN + " *" + ANSI_RESET : "  ";
        writer.println(String.format("%s %-14s %-22s %s", marker, "anthropic",
                "Anthropic Claude", "claude-sonnet-4-20250514"));
        writer.println(ANSI_GRAY + "-".repeat(65) + ANSI_RESET);
        writer.println(ANSI_GREEN + "* " + ANSI_RESET + "当前使用的模型");
        writer.flush();
    }

    /**
     * 处理 {@code /model} 命令：解析服务商/模型/API Key，重建 Agent 并持久化配置。
     *
     * <p>参数中通过启发式（长度 > 50 或以 sk-/fp_/glm-/anthropic- 前缀）识别 API Key，
     * 其余视为模型名；Ollama 模式以占位 "ollama" 作为 Key。切换前会先自动保存当前会话。</p>
     *
     * @param input 原始命令行（含 "/model" 前缀）
     */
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
            // 通过启发式区分模型名与 API Key：长串或带 sk-/fp_/glm-/anthropic- 前缀视为 Key
            boolean hasApiKey = false;
            for (int i = 2; i < parts.length; i++) {
                if (parts[i].length() > 50 || parts[i].startsWith("sk-") || parts[i].startsWith("fp_")
                        || parts[i].startsWith("glm-") || parts[i].startsWith("anthropic-")) {
                    this.currentApiKey = parts[i];
                    hasApiKey = true;
                } else {
                    this.currentModel = parts[i];
                }
            }
            if ("ollama".equalsIgnoreCase(parts[1])) this.currentApiKey = "ollama";

            LLMProvider provider = createProvider(currentProviderName, this.currentApiKey, this.currentModel, this.currentBaseURL);
            this.agent = buildAgent(provider, this.currentModel);

            try {
                Map<String, Object> cfg = configPersistence.load();
                cfg.put("activeProvider", parts[1]);
                Map<String, Object> provs = (Map<String, Object>)
                        cfg.getOrDefault("providers", new LinkedHashMap<>());
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("baseURL", this.currentBaseURL != null ? this.currentBaseURL : "");
                entry.put("apiKey", this.currentApiKey);
                entry.put("model", this.currentModel);
                provs.put(parts[1], entry);
                cfg.put("providers", provs);
                configPersistence.save(cfg);
            } catch (Exception ignored) {
            }

            writer.println(ANSI_GREEN + "已切换到: " + parts[1] + " / " + this.currentModel + " (已保存)" + ANSI_RESET);
        } catch (Exception e) {
            writer.println(ANSI_RED + "切换失败: " + e.getMessage() + ANSI_RESET);
        }
        writer.flush();
    }

    /**
     * 处理 {@code /session} 命令：列出会话（list/无参）、新建会话（new）或切换到指定会话（id）。
     *
     * <p>切换前先自动保存当前会话，再重建 Agent 以挂接到目标会话的上下文。</p>
     *
     * @param input 原始命令行（含 "/session" 前缀）
     */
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
            this.currentSessionName = "Session " + new Date();
            LLMProvider provider = createProvider(this.currentProviderName, this.currentApiKey, this.currentModel, this.currentBaseURL);
            this.agent = buildAgent(provider, this.currentModel);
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
        this.currentSessionName = String.valueOf(meta.get("name"));
        LLMProvider provider = createProvider(this.currentProviderName, this.currentApiKey, this.currentModel, this.currentBaseURL);
        this.agent = buildAgent(provider, this.currentModel);
        writer.println(ANSI_GREEN + "已切换到: " + meta.get("name") + " ("
                + meta.get("messageCount") + " 条消息)" + ANSI_RESET);
        writer.flush();
    }

    /**
     * 处理 {@code /rules} 命令：扫描并展示当前项目的 .aitoolrc 规则文件与行为配置
     * （注入 System Prompt 的规则、额外允许的命令/路径、项目指定模型）。
     */
    private void showRules() {
        var writer = reader.getTerminal().writer();
        try {
            ProjectContextManager ctx = new ProjectContextManager(Path.of(this.workspacePath));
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

    /**
     * JLine3 命令补全器：根据当前已输入前缀，从 {@link #COMMANDS} 候选列表中匹配斜杠命令，
     * 供 Tab 键触发补全。
     */
    static class CommandsCompleter implements Completer {
        @Override

        /**
         * 为输入框提供 Tab 命令补全候选：按当前已输入词前缀，从已注册命令列表中匹配并追加候选。
         *
         * @param reader     JLine 行读取器
         * @param line       当前已解析的输入行（含光标处词）
         * @param candidates 补全候选列表（结果追加至此）
         *
         * @return 无返回值
         */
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
