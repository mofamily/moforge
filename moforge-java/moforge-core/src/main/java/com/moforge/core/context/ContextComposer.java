package com.moforge.core.context;

import java.util.*;
import java.util.stream.Collectors;

/**
 * Java 上下文编排器 — 最小可行实现
 * <p>
 * 负责：
 * 1. 项目上下文检测（语言、框架、包管理器）
 * 2. 对话线程摘要（按轮次分组）
 * 3. 关键词主题检测（基于规则，不依赖 LLM）
 * 4. 上下文 token 估算与截断建议
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class ContextComposer {

    /**
     * 检测出的项目上下文信息，作为 Agent 理解当前工程的「静态画像」。
     */
    public static class ProjectInfo {
        /**
         * 主语言，来自 LANG_KEYWORDS 命中判断（如 Java / Python）
         */
        public String language;
        /**
         * 命中框架（如 Spring Boot / React），可能为 null 表示未识别
         */
        public String framework;
        /**
         * 包管理器（npm / maven / cargo 等）
         */
        public String packageManager;
        /**
         * 构建工具（Vite / Maven / Gradle 等）
         */
        public String buildTool;
        /**
         * 参与检测的全部文件名清单
         */
        public List<String> detectedFiles;
    }

    /**
     * 一段连续对话线程的摘要：把语义相近的相邻消息归并为「话题块」。
     */
    public static class ThreadSummary {
        /**
         * 线程起始轮次（不可变，作为分组边界锚点）
         */
        public final int turnStart;
        /**
         * 线程结束轮次，随消息合并向后延伸
         */
        public int turnEnd;
        /**
         * 该线程识别出的主题（来自 TOPIC_KEYWORDS）
         */
        public String topic;
        /**
         * 线程内累计去重的关键词集合
         */
        public final List<String> keywords;
        /**
         * 一句话简要描述，由 setBrief 生成
         */
        public String brief;

        /**
         * Thread Summary。
         *
         * @param turn     turn
         * @param topic    topic
         * @param keywords keywords
         * @return 执行结果
         */
        ThreadSummary(int turn, String topic, List<String> keywords) {
            this.turnStart = turn;
            this.turnEnd = turn;
            this.topic = topic;
            this.keywords = keywords;
        }

        /**
         * 更新。
         *
         * @param turn turn
         * @return 无返回值
         */
        void update(int turn) {
            this.turnEnd = turn;
        }

        /**
         * set Brief。
         *
         * @param b b
         * @return 无返回值
         */
        void setBrief(String b) {
            this.brief = b;
        }
    }

    // 语言检测关键词
    /**
     * 用于语言识别的关键词集合（命中则推断项目主语言）
     */
    private static final Map<String, List<String>> LANG_KEYWORDS = Map.of(
            "TypeScript", List.of(".ts", ".tsx", "tsconfig", "angular"),
            "JavaScript", List.of(".js", ".jsx", "package.json", "node_modules"),
            "Python", List.of(".py", "requirements.txt", "pyproject.toml", "Pipfile"),
            "Java", List.of(".java", "pom.xml", "build.gradle", ".classpath"),
            "Go", List.of(".go", "go.mod", "go.sum"),
            "Rust", List.of(".rs", "Cargo.toml", "Cargo.lock"),
            "Ruby", List.of(".rb", "Gemfile", "Rakefile"),
            "PHP", List.of(".php", "composer.json"),
            "C/C++", List.of(".c", ".cpp", ".h", ".hpp", "CMakeLists.txt", "Makefile")
    );

    // 框架检测关键词
    /**
     * 用于框架识别的关键词集合（命中则推断技术栈）
     */
    @SuppressWarnings("serial")
    private static final Map<String, List<String>> FW_KEYWORDS = new HashMap<>() {{
        put("React", List.of("react", "jsx", "useState", "useEffect"));
        put("Vue", List.of("vue", "createApp", "defineComponent"));
        put("Angular", List.of("@angular", "ngModule", "Component"));
        put("Next.js", List.of("next", "getServerSideProps", "getStaticProps"));
        put("Nuxt", List.of("nuxt", "defineNuxtConfig"));
        put("Spring Boot", List.of("spring-boot", "@SpringBootApplication", "application.yml"));
        put("Express", List.of("express", "app.get", "app.listen"));
        put("FastAPI", List.of("fastapi", "@app.get", "uvicorn"));
        put("Django", List.of("django", "urlpatterns", "manage.py"));
        put("Flask", List.of("flask", "@app.route"));
        put("Gin", List.of("gin", "gin.Default", "gin.H"));
        put("Echo", List.of("echo", "echo.New"));
    }};

    // 线程主题关键词
    /**
     * 用于话题/主题识别的关键词集合（辅助会话话题摘要）
     */
    @SuppressWarnings("serial")
    private static final Map<String, List<String>> TOPIC_KEYWORDS = new HashMap<>() {{
        put("工具扩展", List.of("tool", "工具", "createTool", "ToolRegistry", "register"));
        put("代码生成", List.of("generate", "生成", "codegen", "template", "skeleton"));
        put("API集成", List.of("api", "endpoint", "route", "controller", "REST"));
        put("数据库", List.of("database", "sql", "orm", "migration", "jdbc"));
        put("前端开发", List.of("component", "组件", "render", "state", "props", "vite"));
        put("安全修复", List.of("security", "安全", "credential", "filter", "block"));
        put("测试", List.of("test", "测试", "assert", "mock", "vitest", "junit"));
        put("构建部署", List.of("build", "构建", "deploy", "部署", "package", "docker"));
        put("文档", List.of("doc", "文档", "readme", "wiki", "spec"));
        put("配置", List.of("config", "配置", "settings", "env", "properties"));
        put("Bug修复", List.of("bug", "fix", "修复", "error", "crash", "null"));
        put("重构", List.of("refactor", "重构", "cleanup", "simplify", "extract"));
    }};

    /**
     * 根据工作区路径与文件清单检测项目上下文（语言 / 框架 / 包管理器 / 构建工具）。
     *
     * <p>纯规则匹配、不依赖 LLM；首个命中的语言/框架即采纳，故结果偏向「主栈」。</p>
     *
     * @param workspacePath 工作区根路径（当前未参与匹配，预留给后续扩展）
     * @param fileNames     工作区内被扫描到的文件名清单
     * @return 填充了检测结果的 {@link ProjectInfo}
     */
    public ProjectInfo detectProject(String workspacePath, List<String> fileNames) {
        ProjectInfo info = new ProjectInfo();
        info.detectedFiles = fileNames;

        // 检测语言
        for (var entry : LANG_KEYWORDS.entrySet()) {
            for (String kw : entry.getValue()) {
                if (fileNames.stream().anyMatch(f -> f.contains(kw))) {
                    info.language = entry.getKey();
                    break;
                }
            }
            if (info.language != null) break;
        }

        // 检测框架
        for (var entry : FW_KEYWORDS.entrySet()) {
            for (String kw : entry.getValue()) {
                if (fileNames.stream().anyMatch(f -> f.toLowerCase().contains(kw.toLowerCase()))) {
                    info.framework = entry.getKey();
                    break;
                }
            }
            if (info.framework != null) break;
        }

        // 检测包管理器
        if (fileNames.contains("package.json")) info.packageManager = "npm";
        else if (fileNames.contains("yarn.lock")) info.packageManager = "yarn";
        else if (fileNames.contains("pnpm-lock.yaml")) info.packageManager = "pnpm";
        else if (fileNames.contains("requirements.txt")) info.packageManager = "pip";
        else if (fileNames.contains("pom.xml")) info.packageManager = "maven";
        else if (fileNames.contains("build.gradle")) info.packageManager = "gradle";
        else if (fileNames.contains("go.mod")) info.packageManager = "go mod";
        else if (fileNames.contains("Cargo.toml")) info.packageManager = "cargo";

        // 检测构建工具
        if (fileNames.contains("vite.config.ts") || fileNames.contains("vite.config.js")) info.buildTool = "Vite";
        else if (fileNames.contains("webpack.config.js")) info.buildTool = "Webpack";
        else if (fileNames.contains("rollup.config.js")) info.buildTool = "Rollup";
        else if (fileNames.contains("Makefile")) info.buildTool = "Make";
        else if (fileNames.contains("pom.xml")) info.buildTool = "Maven";
        else if (fileNames.contains("build.gradle")) info.buildTool = "Gradle";

        return info;
    }

    /**
     * 对对话历史进行线程分组摘要。
     *
     * <p>按「相邻消息主题是否变化」切分线程：主题变化即开启新线程，相同则合并关键词并延伸结束轮次。
     * 最后为每个线程生成一句话 brief（主题 + 前 3 个关键词）。</p>
     *
     * @param messages    对话消息文本列表（按时间顺序）
     * @param currentTurn 当前轮次（预留，用于将来按轮次截断，当前未使用）
     * @return 线程摘要列表；空输入返回空列表
     */
    public List<ThreadSummary> summarizeThreads(List<String> messages, int currentTurn) {
        if (messages == null || messages.isEmpty()) return List.of();

        List<ThreadSummary> summaries = new ArrayList<>();
        ThreadSummary current = null;

        for (int i = 0; i < messages.size(); i++) {
            String msg = messages.get(i);
            String bestTopic = detectTopic(msg);
            List<String> keywords = extractKeywords(msg);

            if (current == null || !bestTopic.equals(current.topic)) {
                current = new ThreadSummary(i, bestTopic, keywords);
                summaries.add(current);
            } else {
                current.update(i);
                Set<String> merged = new HashSet<>(current.keywords);
                merged.addAll(keywords);
                current.keywords.clear();
                current.keywords.addAll(merged);
            }
        }

        // 为每个线程生成简要描述
        for (ThreadSummary ts : summaries) {
            ts.setBrief(ts.topic + ": " + String.join(", ", ts.keywords.subList(
                    0, Math.min(ts.keywords.size(), 3))));
        }

        return summaries;
    }

    /**
     * 探测 Topic。
     *
     * @param text text
     * @return String 结果
     */

    private String detectTopic(String text) {
        String lower = text.toLowerCase();
        for (var entry : TOPIC_KEYWORDS.entrySet()) {
            for (String kw : entry.getValue()) {
                if (lower.contains(kw.toLowerCase())) {
                    return entry.getKey();
                }
            }
        }
        return "通用讨论";
    }

    /**
     * 执行 extractKeywords 操作。
     *
     * @param text text
     * @return List<String> 结果
     */

    private List<String> extractKeywords(String text) {
        String[] words = text.split("[\\s,.!?;:()\\[\\]{}\"']+");
        return Arrays.stream(words)
                .filter(w -> w.length() >= 3 && w.length() <= 30)
                .filter(w -> w.matches("[a-zA-Z0-9\\u4e00-\\u9fa5_-]+"))
                .distinct()
                .limit(10)
                .collect(Collectors.toList());
    }

    /**
     * 估算 token 数量（简易版：CJK 字符按 2 token 计，其余按 1 token 计，最后除以 4 取整）。
     *
     * <p>这是粗略启发式，仅用于上下文截断前的预算评估，不作为计费的精确依据。</p>
     *
     * @param text 待估算的文本，可为 null 或空
     * @return 估算出的 token 数（空文本返回 0，非空至少 1）
     */
    public int estimateTokens(String text) {
        if (text == null || text.isEmpty()) return 0;
        int tokens = 0;
        for (int i = 0; i < text.length(); ) {
            int cp = text.codePointAt(i);
            if (cp > 127) {
                tokens += 2; // CJK characters use ~2 tokens each
            } else {
                tokens += 1;
            }
            i += Character.charCount(cp);
        }
        return Math.max(1, tokens / 4); // rough approximation
    }
}
