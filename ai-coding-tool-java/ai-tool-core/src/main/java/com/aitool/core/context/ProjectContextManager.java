package com.aitool.core.context;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Pattern;

public class ProjectContextManager {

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

    private final Path rootPath;
    private String projectType = "unknown";
    private List<String> configFiles = new ArrayList<>();
    private String structSummary = "";
    private final Map<String, String> fileIndex = new HashMap<>();
    private final List<String> gitignorePatterns = new ArrayList<>();

    public ProjectContextManager(Path rootPath) {
        this.rootPath = rootPath.toAbsolutePath().normalize();
    }

    public ProjectContextManager() {
        this(Path.of(".").toAbsolutePath());
    }

    /**
     * 自动检测项目类型
     */
    public String detectProject() {
        if (!"unknown".equals(projectType)) return projectType;

        File dir = rootPath.toFile();
        String[] files = dir.list();
        if (files == null) files = new String[0];

        for (String file : files) {
            String type = PROJECT_MARKERS.get(file);
            if (type != null) {
                projectType = type;
                configFiles.add(file);
            }
        }
        // 检测 csproj/sln（glob 匹配）
        for (String file : files) {
            if ((file.endsWith(".csproj") || file.endsWith(".sln")) && "unknown".equals(projectType)) {
                projectType = "dotnet";
                configFiles.add(file);
            }
        }

        if (!"unknown".equals(projectType)) {
            structSummary = buildSummary();
        }

        return projectType;
    }

    private String buildSummary() {
        File dir = rootPath.toFile();
        String[] entries = dir.list();
        if (entries == null) return "Type: " + projectType;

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
        return "Type: " + projectType
            + ", Dirs: " + String.join(", ", subdirs.subList(0, Math.min(8, subdirs.size())))
            + ", Files: " + String.join(", ", topFiles.subList(0, Math.min(8, topFiles.size())))
            + (config.isEmpty() ? "" : "\nConfig: " + config);
    }

    /**
     * 深度读取项目配置文件，提取依赖、框架等关键信息。
     */
    private String readConfigSummary() {
        try {
            return switch (projectType) {
                case "node" -> {
                    Path pkgPath = rootPath.resolve("package.json");
                    String raw = Files.readString(pkgPath);
                    var pkg = new com.fasterxml.jackson.databind.ObjectMapper().readValue(raw, Map.class);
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
        walkDir(rootPath, exclude);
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
                    .forEach(gitignorePatterns::add);
            }
        } catch (IOException ignored) { }
    }

    /**
     * 检查路径是否匹配 .gitignore 规则
     */
    private boolean matchesGitignore(String relativePath) {
        for (String pattern : gitignorePatterns) {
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
                } catch (IOException ignored) { }
            }
        }
    }

    /**
     * 搜索相关文件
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
     * 加载项目自定义规则文件（.cursorrules / .aitoolrc）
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
            } catch (IOException ignored) { }
        }
        return null;
    }

    public String getProjectType() { return projectType; }
    public List<String> getConfigFiles() { return configFiles; }
    public String getStructSummary() { return structSummary; }
    public String getRootPath() { return rootPath.toString(); }
}
