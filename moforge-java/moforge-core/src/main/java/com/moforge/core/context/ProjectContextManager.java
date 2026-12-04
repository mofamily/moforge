package com.moforge.core.context;

import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * 项目上下文管理器 — 探测工程类型、读取配置、建立文件索引并加载项目规则。
 *
 * <p>无 LLM 依赖，纯文件系统扫描。典型用途：将检测到的工程画像与自定义规则
 * 注入 System Prompt，使 Agent 理解「当前在哪个项目里工作」。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class ProjectContextManager {

    /**
     * 标志性文件 → 工程类型 的映射；命中其一即可判定主语言栈
     */
    private static final Map<String, String> PROJECT_MARKERS = new LinkedHashMap<>();

    static {
        PROJECT_MARKERS.put("package.json", "node");
        PROJECT_MARKERS.put("pom.xml", "java");
        PROJECT_MARKERS.put("build.gradle", "java");
        PROJECT_MARKERS.put("build.gradle.kts", "java");
        PROJECT_MARKERS.put("requirements.txt", "python");
        PROJECT_MARKERS.put("pyproject.toml", "python");
        PROJECT_MARKERS.put("setup.py", "python");
        PROJECT_MARKERS.put("go.mod", "go");
        PROJECT_MARKERS.put("Cargo.toml", "rust");
        PROJECT_MARKERS.put("composer.json", "php");
        PROJECT_MARKERS.put("Gemfile", "ruby");
    }

    /**
     * 规范化后的项目根目录绝对路径
     */
    private final Path rootPath;
    /**
     * 已识别的工程类型；"unknown" 表示尚未检测
     */
    private String projectType = "unknown";
    /**
     * 命中的标志性配置文件名列表
     */
    private List<String> configFiles = new ArrayList<>();
    /**
     * 工程结构的一句话摘要（类型 + 目录 + 文件 + 配置）
     */
    private String structSummary = "";
    /**
     * 相对路径 → 文件内容的全量索引，供 findRelevantFiles 检索
     */
    private final Map<String, String> fileIndex = new HashMap<>();
    /**
     * 解析自 .gitignore 的忽略规则，索引时用于跳过无关文件
     */
    private final List<String> gitignorePatterns = new ArrayList<>();

    /**
     * Project Context Manager。
     *
     * @param rootPath root Path
     */
    public ProjectContextManager(Path rootPath) {
        this.rootPath = rootPath.toAbsolutePath().normalize();
    }

    /**
     * Project Context Manager。
     */
    public ProjectContextManager() {
        this(Path.of(".").toAbsolutePath());
    }

    /**
     * 自动检测项目类型（幂等：已检测过则直接返回缓存结果）。
     *
     * @return 工程类型标识（node / java / python / go / rust / php / ruby / dotnet / unknown）
     */
    public String detectProject() {
        if (!"unknown".equals(this.projectType)) return this.projectType;

        File dir = rootPath.toFile();
        String[] files = dir.list();
        if (files == null) files = new String[0];

        for (String file : files) {
            String type = PROJECT_MARKERS.get(file);
            if (type != null) {
                this.projectType = type;
                configFiles.add(file);
            }
        }
        // 检测 csproj/sln（glob 匹配）
        for (String file : files) {
            if ((file.endsWith(".csproj") || file.endsWith(".sln")) && "unknown".equals(this.projectType)) {
                this.projectType = "dotnet";
                configFiles.add(file);
            }
        }

        if (!"unknown".equals(this.projectType)) {
            this.structSummary = buildSummary();
        }

        return this.projectType;
    }

    /**
     * 生成工程结构摘要：列出顶层目录/文件与配置要点，跳过 node_modules 等噪声目录。
     */
    private String buildSummary() {
        File dir = rootPath.toFile();
        String[] entries = dir.list();
        if (entries == null) return "Type: " + this.projectType;

        List<String> subdirs = new ArrayList<>();
        List<String> topFiles = new ArrayList<>();
        Set<String> skip = Set.of("node_modules", "target", ".git", "dist", "build");

        for (String e : entries) {
            if (e.startsWith(".")) continue;
            File f = new File(dir, e);
            if (f.isDirectory() && !skip.contains(e)) subdirs.add(e);
            else if (f.isFile()) topFiles.add(e);
        }

        String config = readConfigSummary();
        return "Type: " + this.projectType
                + ", Dirs: " + String.join(", ", subdirs.subList(0, Math.min(8, subdirs.size())))
                + ", Files: " + String.join(", ", topFiles.subList(0, Math.min(8, topFiles.size())))
                + (config.isEmpty() ? "" : "\nConfig: " + config);
    }

    /**
     * 深度读取项目配置文件，提取依赖、框架等关键信息。
     */
    private String readConfigSummary() {
        try {
            return switch (this.projectType) {
                case "node" -> {
                    Path pkgPath = rootPath.resolve("package.json");
                    String raw = Files.readString(pkgPath);
                    var pkg = new ObjectMapper().readValue(raw, Map.class);
                    String name = (String) pkg.getOrDefault("name", "unknown");
                    @SuppressWarnings("unchecked")
                    Map<String, String> deps = (Map<String, String>) pkg.getOrDefault("dependencies", Map.of());
                    @SuppressWarnings("unchecked")
                    Map<String, String> devDeps = (Map<String, String>) pkg.getOrDefault("devDependencies", Map.of());
                    Map<String, String> allDeps = new LinkedHashMap<>(deps);
                    allDeps.putAll(devDeps);
                    String depNames = String.join(", ", allDeps.keySet().stream().limit(20).toList());
                    yield "Name: " + name + ", Deps: " + depNames;
                }
                case "java" -> {
                    Path pomPath = rootPath.resolve("pom.xml");
                    String pomRaw = Files.readString(pomPath);
                    var artMatcher = Pattern.compile("<artifactId>(\\S+)</artifactId>").matcher(pomRaw);
                    String artifact = artMatcher.find() ? artMatcher.group(1) : "unknown";
                    var depMatcher = Pattern.compile("<groupId>(\\S+)</groupId>").matcher(pomRaw);
                    List<String> groups = new ArrayList<>();
                    while (depMatcher.find()) groups.add(depMatcher.group(1));
                    yield "Artifact: " + artifact + ", Groups: " + String.join(", ", groups.stream().limit(10).toList());
                }
                case "python" -> {
                    Path reqPath = rootPath.resolve("requirements.txt");
                    if (Files.exists(reqPath)) {
                        List<String> deps = Files.readAllLines(reqPath).stream()
                                .filter(l -> !l.trim().isEmpty() && !l.trim().startsWith("#"))
                                .limit(15).toList();
                        yield "Deps: " + String.join(", ", deps);
                    }
                    yield "";
                }
                case "go" -> {
                    String modRaw = Files.readString(rootPath.resolve("go.mod"));
                    var modMatcher = Pattern.compile("module\\s+(\\S+)").matcher(modRaw);
                    yield "Module: " + (modMatcher.find() ? modMatcher.group(1) : "unknown");
                }
                case "rust" -> {
                    String cargoRaw = Files.readString(rootPath.resolve("Cargo.toml"));
                    var nameMatcher = Pattern.compile("name\\s*=\\s*\"(\\S+)\"").matcher(cargoRaw);
                    yield "Crate: " + (nameMatcher.find() ? nameMatcher.group(1) : "unknown");
                }
                default -> "";
            };
        } catch (Exception e) {
            return "";
        }
    }

    /**
     * 构建文件内容索引
     */
    public void buildIndex() {
        loadGitignore();
        Set<String> exclude = Set.of("node_modules", ".git", "dist", "target", "build", ".next", "coverage", "__pycache__", ".venv", "vendor");
        walkDir(this.rootPath, exclude);
    }

    /**
     * 加载并解析 .gitignore 文件
     */
    private void loadGitignore() {
        try {
            Path gitignore = rootPath.resolve(".gitignore");
            if (Files.exists(gitignore)) {
                Files.readAllLines(gitignore).stream()
                        .map(String::trim)
                        .filter(l -> !l.isEmpty() && !l.startsWith("#"))
                        .map(l -> l.replaceAll("/+$", ""))
                        .forEach(this.gitignorePatterns::add);
            }
        } catch (IOException ignored) {
        }
    }

    /**
     * 检查路径是否匹配 .gitignore 规则
     */
    private boolean matchesGitignore(String relativePath) {
        for (String pattern : this.gitignorePatterns) {
            if (pattern.startsWith("/")) {
                String sub = pattern.substring(1);
                if (relativePath.equals(sub) || relativePath.startsWith(sub + "/")) return true;
            } else if (pattern.endsWith("/")) {
                String sub = pattern.substring(0, pattern.length() - 1);
                if (relativePath.equals(sub) || relativePath.startsWith(sub + "/")) return true;
            } else if (pattern.contains("*")) {
                String regex = "^" + pattern.replace(".", "\\.").replace("*", ".*") + "$";
                String fileName = relativePath.contains("/")
                        ? relativePath.substring(relativePath.lastIndexOf('/') + 1) : relativePath;
                if (Pattern.matches(regex, relativePath) || Pattern.matches(regex, fileName)) return true;
            } else {
                if (relativePath.equals(pattern) || relativePath.startsWith(pattern + "/")
                        || relativePath.endsWith("/" + pattern)) return true;
            }
        }
        return false;
    }

    /**
     * 执行 walkDir 操作。
     *
     * @param dir     目录
     * @param exclude exclude
     */

    private void walkDir(Path dir, Set<String> exclude) {
        File[] entries = dir.toFile().listFiles();
        if (entries == null) return;

        for (File entry : entries) {
            String name = entry.getName();
            if (name.startsWith(".") || exclude.contains(name)) continue;

            String relative = rootPath.relativize(entry.toPath()).toString();
            if (matchesGitignore(relative)) continue;

            if (entry.isDirectory()) {
                walkDir(entry.toPath(), exclude);
            } else if (entry.isFile() && name.matches(".*\\.(ts|js|java|py|go|rs|vue|jsx|tsx|json|xml|yaml|yml|md|css|html|toml|gradle|kts)$")) {
                try {
                    String content = Files.readString(entry.toPath());
                    fileIndex.put(relative, content);
                } catch (IOException ignored) {
                }
            }
        }
    }

    /**
     * 按查询串查找最相关的文件。
     *
     * <p>未建索引时先 {@link #buildIndex()}；按「路径包含关键词 +3 分、内容包含查询 +5 分」打分后降序取前 maxResults。</p>
     *
     * @param query      查询串（按空白分词后逐词匹配）
     * @param maxResults 返回结果上限
     * @return 相对路径 → 相关性得分 的有序条目列表（得分降序）
     */
    public List<Map.Entry<String, Integer>> findRelevantFiles(String query, int maxResults) {
        if (fileIndex.isEmpty()) buildIndex();

        String[] keywords = query.toLowerCase().split("\\s+");
        Map<String, Integer> scores = new LinkedHashMap<>();

        for (var entry : fileIndex.entrySet()) {
            int score = 0;
            String lowerPath = entry.getKey().toLowerCase();
            for (String kw : keywords) {
                if (lowerPath.contains(kw)) score += 3;
            }
            if (entry.getValue().toLowerCase().contains(query.toLowerCase())) score += 5;
            if (score > 0) {
                scores.put(entry.getKey(), score);
            }
        }

        return scores.entrySet().stream()
                .sorted((a, b) -> b.getValue() - a.getValue())
                .limit(maxResults)
                .toList();
    }

    /**
     * 加载项目自定义规则文件（.cursorrules / .aitoolrc），注入到 System Prompt。
     *
     * @return 首个命中的非空规则文本；未找到返回 null
     */
    public String loadProjectRules() {
        String[] ruleFiles = {".cursorrules", ".aitoolrc", ".aitoolrules"};
        for (String fileName : ruleFiles) {
            try {
                Path rulePath = rootPath.resolve(fileName);
                if (Files.exists(rulePath)) {
                    String content = Files.readString(rulePath).trim();
                    if (!content.isEmpty()) return content;
                }
            } catch (IOException ignored) {
            }
        }
        return null;
    }

    /**
     * .aitoolrc 结构化配置 — 从规则文件解析出的「行为 + 安全 + 设置」三段式配置。
     */
    public static class AitoolrcConfig {
        /**
         * Behavior 段：对 Agent 的行为偏好说明文本
         */
        public String behavior = "";
        /**
         * Security 段：被允许执行的命令白名单
         */
        public List<String> allowedCommands;
        /**
         * Security 段：被允许访问的路径白名单
         */
        public List<String> allowedPaths;
        /**
         * Settings 段：覆盖的模型名（如 deepseek-chat）
         */
        public String model;
    }

    /**
     * 解析 .aitoolrc 结构化配置（含 Behavior + Security + Settings）。
     *
     * @return 解析出的 {@link AitoolrcConfig}；未找到规则文件返回 null
     */
    public AitoolrcConfig loadAitoolrc() {
        String[] ruleFiles = {".cursorrules", ".aitoolrc", ".aitoolrules"};
        for (String fileName : ruleFiles) {
            try {
                Path rulePath = rootPath.resolve(fileName);
                if (Files.exists(rulePath)) {
                    String content = Files.readString(rulePath).trim();
                    if (!content.isEmpty()) return parseAitoolrc(content);
                }
            } catch (IOException ignored) {
            }
        }
        return null;
    }

    /**
     * 列出规则文件状态 — 便于 CLI 提示用户当前生效的规则来源。
     */
    public static class RuleFileStatus {
        /**
         * 规则文件名（.cursorrules / .aitoolrc / .aitoolrules）
         */
        public String fileName;
        /**
         * 该文件是否存在于项目根
         */
        public boolean exists;
        /**
         * 文件字节大小（不存在时为 0）
         */
        public long size;

        /**
         * Rule File Status。
         *
         * @param fn fn
         * @param ex ex
         * @param sz sz
         * @return 执行结果
         */
        public RuleFileStatus(String fn, boolean ex, long sz) {
            this.fileName = fn;
            this.exists = ex;
            this.size = sz;
        }
    }

    /**
     * 列出 RuleFiles。
     *
     * @return List<RuleFileStatus> 结果
     */

    public List<RuleFileStatus> listRuleFiles() {
        String[] ruleFiles = {".cursorrules", ".aitoolrc", ".aitoolrules"};
        List<RuleFileStatus> results = new ArrayList<>();
        for (String fileName : ruleFiles) {
            try {
                Path rulePath = rootPath.resolve(fileName);
                if (Files.exists(rulePath)) {
                    results.add(new RuleFileStatus(fileName, true, Files.size(rulePath)));
                } else {
                    results.add(new RuleFileStatus(fileName, false, 0));
                }
            } catch (IOException e) {
                results.add(new RuleFileStatus(fileName, false, 0));
            }
        }
        return results;
    }

    /**
     * 解析 Aitoolrc。
     *
     * @param content content
     * @return AitoolrcConfig 结果
     */

    private static AitoolrcConfig parseAitoolrc(String content) {
        AitoolrcConfig config = new AitoolrcConfig();
        List<String> behaviorLines = new ArrayList<>();
        List<String> securityLines = new ArrayList<>();
        List<String> settingsLines = new ArrayList<>();
        List<String> currentSection = behaviorLines;

        for (String line : content.split("\n")) {
            String trimmed = line.trim();
            if (trimmed.startsWith("# ")) {
                String sectionName = trimmed.replaceAll("^#\\s+", "").toLowerCase();
                if (sectionName.startsWith("behavior")) currentSection = behaviorLines;
                else if (sectionName.startsWith("security")) currentSection = securityLines;
                else if (sectionName.startsWith("settings")) currentSection = settingsLines;
                continue;
            }
            currentSection.add(line);
        }

        config.behavior = String.join("\n", behaviorLines).trim();

        String secText = String.join("\n", securityLines);
        Matcher cmdMatch = Pattern
                .compile("allowed_commands\\s*:\\s*(.+)", Pattern.CASE_INSENSITIVE)
                .matcher(secText);
        if (cmdMatch.find()) {
            config.allowedCommands = Arrays.stream(cmdMatch.group(1).split(","))
                    .map(String::trim).filter(s -> !s.isEmpty()).collect(Collectors.toList());
        }

        Matcher pathMatch = Pattern
                .compile("allowed_paths\\s*:\\s*(.+)", Pattern.CASE_INSENSITIVE)
                .matcher(secText);
        if (pathMatch.find()) {
            config.allowedPaths = Arrays.stream(pathMatch.group(1).split(","))
                    .map(String::trim).filter(s -> !s.isEmpty()).collect(Collectors.toList());
        }

        String setText = String.join("\n", settingsLines);
        Matcher modelMatch = Pattern
                .compile("model\\s*:\\s*(.+)", Pattern.CASE_INSENSITIVE)
                .matcher(setText);
        if (modelMatch.find()) {
            config.model = modelMatch.group(1).trim();
        }

        return config;
    }

    /**
     * get Project Type。
     *
     * @return 执行结果
     */
    public String getProjectType() {
        return this.projectType;
    }

    /**
     * get Config Files。
     *
     * @return 执行结果
     */
    public List<String> getConfigFiles() {
        return this.configFiles;
    }

    /**
     * get Struct Summary。
     *
     * @return 执行结果
     */
    public String getStructSummary() {
        return this.structSummary;
    }

    /**
     * get Root Path。
     *
     * @return 执行结果
     */
    public String getRootPath() {
        return rootPath.toString();
    }
}
