package com.aitool.core.context;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

public class ProjectContextManager {

    private static final Map<String, String> PROJECT_MARKERS = Map.of(
        "package.json", "node",
        "pom.xml", "java",
        "build.gradle", "java",
        "build.gradle.kts", "java",
        "requirements.txt", "python",
        "pyproject.toml", "python",
        "setup.py", "python",
        "go.mod", "go",
        "Cargo.toml", "rust"
    );

    private final Path rootPath;
    private String projectType = "unknown";
    private List<String> configFiles = new ArrayList<>();
    private String structSummary = "";
    private final Map<String, String> fileIndex = new HashMap<>();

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

        return "Type: " + projectType
            + ", Dirs: " + String.join(", ", subdirs.subList(0, Math.min(8, subdirs.size())))
            + ", Files: " + String.join(", ", topFiles.subList(0, Math.min(8, topFiles.size())));
    }

    /**
     * 构建文件内容索引
     */
    public void buildIndex() {
        Set<String> exclude = Set.of("node_modules", ".git", "dist", "target", "build", ".next", "coverage");
        walkDir(rootPath, exclude);
    }

    private void walkDir(Path dir, Set<String> exclude) {
        File[] entries = dir.toFile().listFiles();
        if (entries == null) return;

        for (File entry : entries) {
            String name = entry.getName();
            if (name.startsWith(".") || exclude.contains(name)) continue;

            if (entry.isDirectory()) {
                walkDir(entry.toPath(), exclude);
            } else if (entry.isFile() && name.matches(".*\\.(ts|js|java|py|go|rs|vue|jsx|tsx|json|xml|yaml|yml|md|css|html)$")) {
                try {
                    String content = Files.readString(entry.toPath());
                    String relative = rootPath.relativize(entry.toPath()).toString();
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

    public String getProjectType() { return projectType; }
    public List<String> getConfigFiles() { return configFiles; }
    public String getStructSummary() { return structSummary; }
    public String getRootPath() { return rootPath.toString(); }
}
