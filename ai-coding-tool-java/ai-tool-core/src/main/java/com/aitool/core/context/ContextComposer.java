package com.aitool.core.context;

import java.util.*;
import java.util.stream.Collectors;

/**
 * Java 上下文编排器 — 最小可行实现
 *
 * 负责：
 * 1. 项目上下文检测（语言、框架、包管理器）
 * 2. 对话线程摘要（按轮次分组）
 * 3. 关键词主题检测（基于规则，不依赖 LLM）
 * 4. 上下文 token 估算与截断建议
 */
public class ContextComposer {

    public static class ProjectInfo {
        public String language;
        public String framework;
        public String packageManager;
        public String buildTool;
        public List<String> detectedFiles;
    }

    public static class ThreadSummary {
        public final int turnStart;
        public int turnEnd;
        public String topic;
        public final List<String> keywords;
        public String brief;

        ThreadSummary(int turn, String topic, List<String> keywords) {
            this.turnStart = turn;
            this.turnEnd = turn;
            this.topic = topic;
            this.keywords = keywords;
        }

        void update(int turn) { this.turnEnd = turn; }
        void setBrief(String b) { this.brief = b; }
    }

    // 语言检测关键词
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
     * 检测项目上下文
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
     * 对对话历史进行线程分组摘要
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
     * 估算 token 数量 (简易版: 1 token ≈ 3 characters for CJK, 1 token ≈ 4 chars for ASCII)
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
