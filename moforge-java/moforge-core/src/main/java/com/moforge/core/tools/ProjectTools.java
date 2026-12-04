package com.moforge.core.tools;

import com.moforge.core.model.*;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * 项目操作工具集 — 自动探测项目类型并执行构建、测试、依赖安装、Lint 等工程化任务，
 * 并提供后台进程管理（启动/列出/终止长运行命令）。
 *
 * <p>工具列表：background_terminal、process_kill、process_list、build、install_deps、
 * test、lint、typecheck、project_detect。构建/测试命令通过项目类型自动探测，
 * 也可由调用方传入自定义命令覆盖。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class ProjectTools {

    /**
     * 后台进程登记表：键为 background_terminal 分配的唯一 ID，值为对应子进程，用于后续查询与终止
     */
    private static final Map<String, Process> activeProcesses = new ConcurrentHashMap<>();

    /**
     * 创建项目操作工具集（共 9 个工具）。
     *
     * @return 工具列表
     */
    public static List<Tool> createAll() {
        return List.of(
                backgroundTerminal(), processKill(), processList(),
                build(), installDeps(), test(),
                lint(), typecheck(), projectDetect()
        );
    }

    /**
     * 在指定目录下以 Shell 执行命令，返回（截断后的）合并输出文本。
     * 进程未在 timeoutSec 秒内结束则强制销毁；异常被吞掉转为 "Error: ..." 说明。
     *
     * @param command    要执行的 Shell 命令
     * @param cwd        工作目录
     * @param timeoutSec 超时秒数
     * @return 输出文本（最长 8000 字符）或错误说明
     */
    static String runCommand(String command, String cwd, int timeoutSec) {
        try {
            ProcessBuilder pb = new ProcessBuilder("sh", "-c", command);
            pb.directory(new File(cwd));
            pb.redirectErrorStream(true);
            Process p = pb.start();
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String line;
                int chars = 0;
                // 输出上限 8000 字符，避免构建/测试的大量日志挤占 LLM 上下文
                while ((line = r.readLine()) != null && chars < 8000) {
                    sb.append(line).append("\n");
                    chars += line.length() + 1;
                }
            }
            boolean done = p.waitFor(timeoutSec, TimeUnit.SECONDS);
            if (!done) p.destroyForcibly();
            return sb.toString().trim();
        } catch (Exception e) {
            return "Error: " + e.getMessage();
        }
    }

    // ================================================================
    // background_terminal
    // ================================================================

    /**
     * 创建 background_terminal 工具：后台启动长运行命令（如开发服务器），返回进程 ID。风险 MODERATE，需批准。
     *
     * @return background_terminal 工具实例
     */
    public static Tool backgroundTerminal() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "background_terminal",
                        "在后台启动长时间运行的命令(如开发服务器npm run dev)。返回进程 ID 供后续查询或终止。",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "command", Map.of("type", "string", "description", "要执行的 Shell 命令")
                                ),
                                "required", List.of("command")
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.MODERATE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return true;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String command = (String) params.get("command");
                try {
                    ProcessBuilder pb = new ProcessBuilder("sh", "-c", command);
                    pb.directory(new File(context.workspacePath()));
                    pb.redirectErrorStream(true);
                    Process p = pb.start();
                    String id = "proc_" + System.currentTimeMillis();
                    activeProcesses.put(id, p);
                    return new ToolResult(true, "Process started\nID: " + id + "\nCommand: " + command, null);
                } catch (Exception e) {
                    return new ToolResult(false, "", "Failed: " + e.getMessage());
                }
            }
        };
    }

    // ================================================================
    // process_kill
    // ================================================================

    /**
     * 创建 process_kill 工具：终止由 background_terminal 启动的后台进程。风险 MODERATE，需批准。
     *
     * @return process_kill 工具实例
     */
    public static Tool processKill() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "process_kill",
                        "Terminate a background process started by background_terminal.",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "id", Map.of("type", "string", "description", "Process ID returned by background_terminal")
                                ),
                                "required", List.of("id")
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.MODERATE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return true;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String id = (String) params.get("id");
                Process p = activeProcesses.remove(id);
                if (p == null) return new ToolResult(false, "", "Process " + id + " not found");
                p.destroyForcibly();
                return new ToolResult(true, "Process " + id + " terminated", null);
            }
        };
    }

    // ================================================================
    // process_list
    // ================================================================

    /**
     * 执行 processList 操作。
     *
     * @return Tool 结果
     */
    public static Tool processList() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "process_list",
                        "List all background processes started by background_terminal.",
                        Map.of("type", "object", "properties", Map.of())
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                if (activeProcesses.isEmpty()) return new ToolResult(true, "No running background processes", null);
                StringBuilder sb = new StringBuilder("Running processes:\n");
                activeProcesses.forEach((id, p) -> {
                    sb.append(id).append(" alive=").append(p.isAlive()).append("\n");
                });
                return new ToolResult(true, sb.toString().trim(), null);
            }
        };
    }

    // ================================================================
    // build
    // ================================================================

    /**
     * 创建 build 工具：自动探测构建工具并执行构建，或用 custom 参数指定命令。风险 MODERATE。
     *
     * @return build 工具实例
     */
    public static Tool build() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "build",
                        "Build the project. Auto-detects build tool:\n" +
                                "- Node.js: npm run build / yarn build\n" +
                                "- Java/Maven: mvn compile -q\n" +
                                "- Java/Gradle: gradle build -q\n" +
                                "- Go: go build ./...\n" +
                                "- Rust: cargo build\n" +
                                "- Python: python -m compileall .",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "custom", Map.of("type", "string", "description", "Custom build command, overrides auto-detect")
                                )
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.MODERATE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String cwd = context.workspacePath();
                String custom = (String) params.get("custom");
                if (custom != null) {
                    String r = runCommand(custom, cwd, 120);
                    return new ToolResult(true, r, null);
                }
                String cmd = detectBuildCommand(cwd);
                if (cmd == null) return new ToolResult(false, "", "Cannot detect project type. Use custom parameter.");
                String r = runCommand(cmd, cwd, 120);
                return new ToolResult(true, r, null);
            }
        };
    }

    /**
     * 根据工作目录下的特征文件（package.json/pom.xml/go.mod 等）探测应使用的构建命令。
     *
     * @param cwd 项目根目录
     * @return 构建命令字符串；无法识别时返回 null（由调用方提示用户用 custom 参数）
     */
    static String detectBuildCommand(String cwd) {
        if (new File(cwd, "package.json").exists()) {
            try {
                String raw = Files.readString(Path.of(cwd, "package.json"));
                if (raw.contains("\"build\"")) return "npm run build";
                return "npx tsc --noEmit";
            } catch (Exception e) {
                return "npm run build";
            }
        }
        if (new File(cwd, "pom.xml").exists()) return "mvn compile -q -DskipTests";
        if (new File(cwd, "build.gradle").exists() || new File(cwd, "build.gradle.kts").exists())
            return "gradle build -x test -q";
        if (new File(cwd, "go.mod").exists()) return "go build ./...";
        if (new File(cwd, "Cargo.toml").exists()) return "cargo build 2>&1";
        return null;
    }

    /**
     * 根据项目特征文件探测应使用的测试命令。
     *
     * @param cwd 项目根目录
     * @return 测试命令字符串（未知类型回退到 pytest）
     */
    static String detectTestCommand(String cwd) {
        if (new File(cwd, "package.json").exists()) {
            try {
                String raw = Files.readString(Path.of(cwd, "package.json"));
                if (raw.contains("\"test\"")) return "npm test";
                return "npx jest --no-coverage 2>/dev/null || npx vitest run";
            } catch (Exception e) {
                return "npm test";
            }
        }
        if (new File(cwd, "pom.xml").exists()) return "mvn test -q";
        if (new File(cwd, "go.mod").exists()) return "go test ./...";
        if (new File(cwd, "Cargo.toml").exists()) return "cargo test";
        return "python -m pytest -q";
    }

    // ================================================================
    // install_deps
    // ================================================================

    /**
     * 创建 install_deps 工具：按包管理器（pnpm/yarn/npm/mvn/go/...）安装依赖。风险 MODERATE。
     *
     * @return install_deps 工具实例
     */
    public static Tool installDeps() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "install_deps",
                        "Install project dependencies. Auto-detects package manager:\n" +
                                "- Node.js: npm/yarn/pnpm install (detects lock file)\n" +
                                "- Python: pip install -r requirements.txt\n" +
                                "- Java/Maven: mvn dependency:resolve\n" +
                                "- Go: go mod download\n" +
                                "- Rust: cargo fetch",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "packages", Map.of("type", "string", "description", "Package names to install (space-separated), empty for all deps")
                                )
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.MODERATE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String cwd = context.workspacePath();
                String pkgs = (String) params.get("packages");
                String cmd;

                if (new File(cwd, "pnpm-lock.yaml").exists()) {
                    cmd = (pkgs != null) ? "pnpm add " + pkgs : "pnpm install";
                } else if (new File(cwd, "yarn.lock").exists()) {
                    cmd = (pkgs != null) ? "yarn add " + pkgs : "yarn install";
                } else if (new File(cwd, "package.json").exists()) {
                    cmd = (pkgs != null) ? "npm install " + pkgs : "npm install";
                } else if (new File(cwd, "pom.xml").exists()) {
                    cmd = "mvn dependency:resolve -q";
                } else if (new File(cwd, "go.mod").exists()) {
                    cmd = "go mod download";
                } else if (new File(cwd, "Cargo.toml").exists()) {
                    cmd = "cargo fetch";
                } else {
                    return new ToolResult(false, "", "Cannot detect project type");
                }
                String r = runCommand(cmd, cwd, 120);
                return new ToolResult(true, r, null);
            }
        };
    }

    // ================================================================
    // test
    // ================================================================

    /**
     * 创建 test 工具：自动探测测试框架并运行测试，可用 filter 限定范围。风险 SAFE。
     *
     * @return test 工具实例
     */
    public static Tool test() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "test",
                        "Run project tests. Auto-detects test framework:\n" +
                                "- Node.js: jest/vitest\n" +
                                "- Java: mvn test\n" +
                                "- Go: go test\n" +
                                "- Rust: cargo test\n" +
                                "- Python: pytest",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "filter", Map.of("type", "string", "description", "Test filter: file path or test name")
                                )
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String cwd = context.workspacePath();
                String filter = (String) params.get("filter");
                String cmd = detectTestCommand(cwd);
                if (filter != null) {
                    if (new File(cwd, "pom.xml").exists()) cmd += " -Dtest=" + filter;
                    else if (new File(cwd, "go.mod").exists()) cmd += " -run " + filter;
                    else cmd += " " + filter;
                }
                String r = runCommand(cmd, cwd, 120);
                return new ToolResult(true, r, null);
            }
        };
    }

    // ================================================================
    // lint
    // ================================================================

    /**
     * 创建 lint 工具：自动探测并使用对应 Linter（eslint/checkstyle/golangci-lint 等）。风险 SAFE。
     *
     * @return lint 工具实例
     */
    public static Tool lint() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "lint",
                        "Run code linter. Auto-detects linter:\n" +
                                "- Node.js: eslint\n" +
                                "- Java: mvn checkstyle:check\n" +
                                "- Python: ruff / flake8\n" +
                                "- Go: golangci-lint\n" +
                                "- Rust: cargo clippy",
                        Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "File/directory to check, default all")
                                )
                        )
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String cwd = context.workspacePath();
                String target = params.getOrDefault("path", ".").toString();
                String cmd;

                if (new File(cwd, "package.json").exists()) {
                    cmd = "npx eslint " + target + " --format compact 2>/dev/null || echo \"no linter configured\"";
                } else if (new File(cwd, "pom.xml").exists()) {
                    cmd = "mvn checkstyle:check -q";
                } else if (new File(cwd, "go.mod").exists()) {
                    cmd = "golangci-lint run " + target;
                } else if (new File(cwd, "Cargo.toml").exists()) {
                    cmd = "cargo clippy -- -D warnings 2>&1";
                } else {
                    cmd = "ruff check " + target + " 2>/dev/null || flake8 " + target;
                }
                String r = runCommand(cmd, cwd, 60);
                return new ToolResult(true, r.isEmpty() ? "No lint issues" : r, null);
            }
        };
    }

    // ================================================================
    // typecheck
    // ================================================================

    /**
     * 创建 typecheck 工具：运行类型检查（tsc --noEmit / go vet / mypy）。风险 SAFE。
     *
     * @return typecheck 工具实例
     */
    public static Tool typecheck() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "typecheck",
                        "Run type checker. Auto-detects:\n" +
                                "- TypeScript: npx tsc --noEmit\n" +
                                "- Python: mypy .\n" +
                                "- Go: go vet ./...",
                        Map.of("type", "object", "properties", Map.of())
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String cwd = context.workspacePath();
                String cmd;
                if (new File(cwd, "tsconfig.json").exists()) {
                    cmd = "npx tsc --noEmit 2>&1";
                } else if (new File(cwd, "go.mod").exists()) {
                    cmd = "go vet ./... 2>&1";
                } else {
                    cmd = "mypy . 2>/dev/null || echo \"no type checker configured\"";
                }
                String r = runCommand(cmd, cwd, 60);
                return new ToolResult(true, r.isEmpty() ? "No type errors" : r, null);
            }
        };
    }

    // ================================================================
    // project_detect
    // ================================================================

    /**
     * 创建 project_detect 工具：探测项目类型、框架、包管理器与脚本，建议在任意工程操作前调用。风险 SAFE。
     *
     * @return project_detect 工具实例
     */
    public static Tool projectDetect() {

        /**
         * Tool。
         *
         * @return 执行结果
         */
        return new Tool() {

            /**
             * definition。
             *
             * @return 执行结果
             */
            @Override
            public ToolDefinition definition() {
                return new ToolDefinition(new ToolFunction(
                        "project_detect",
                        "Detect project type, framework, package manager, and available scripts. Call before any project operation.",
                        Map.of("type", "object", "properties", Map.of())
                ));
            }

            /**
             * 返回该工具的风险等级，供 HITL 授权门禁判定。
             *
             * @return 执行结果
             */
            @Override
            public RiskLevel riskLevel() {
                return RiskLevel.SAFE;
            }

            /**
             * 判断执行前是否需要用户显式授权。
             *
             * @return 执行结果
             */
            @Override
            public boolean requiresApproval() {
                return false;
            }

            @Override

            /**
             * 执行该工具的具体逻辑，返回结构化结果。
             *
             * @param String String
             * @param params params
             * @param context context
             *
             * @return 执行结果
             */
            public ToolResult execute(Map<String, Object> params, ToolContext context) {
                String cwd = context.workspacePath();
                List<String> info = new ArrayList<>();

                if (new File(cwd, "package.json").exists()) {
                    info.add("Type: Node.js");
                    if (new File(cwd, "pnpm-lock.yaml").exists()) info.add("Package manager: pnpm");
                    else if (new File(cwd, "yarn.lock").exists()) info.add("Package manager: yarn");
                    else info.add("Package manager: npm");
                    try {
                        String raw = Files.readString(Path.of(cwd, "package.json"));
                        if (raw.contains("\"next\"")) info.add("Framework: Next.js");
                        if (raw.contains("\"react\"")) info.add("Framework: React");
                        if (raw.contains("\"vue\"")) info.add("Framework: Vue");
                        if (raw.contains("\"vite\"")) info.add("Build: Vite");
                        if (raw.contains("\"typescript\"") || raw.contains("\"@types/"))
                            info.add("Language: TypeScript");
                        if (raw.contains("\"express\"")) info.add("Framework: Express");
                        if (raw.contains("\"tailwindcss\"")) info.add("CSS: Tailwind");
                    } catch (Exception ignored) {
                    }
                }
                if (new File(cwd, "pom.xml").exists()) {
                    info.add("Type: Java/Maven");
                    try {
                        String raw = Files.readString(Path.of(cwd, "pom.xml"));
                        if (raw.contains("spring-boot")) info.add("Framework: Spring Boot");
                        if (raw.contains("quarkus")) info.add("Framework: Quarkus");
                    } catch (Exception ignored) {
                    }
                }
                if (new File(cwd, "build.gradle").exists() || new File(cwd, "build.gradle.kts").exists())
                    info.add("Type: Java/Gradle");
                if (new File(cwd, "go.mod").exists()) info.add("Type: Go");
                if (new File(cwd, "Cargo.toml").exists()) info.add("Type: Rust");
                if (new File(cwd, "requirements.txt").exists() || new File(cwd, "pyproject.toml").exists())
                    info.add("Type: Python");
                if (new File(cwd, "Gemfile").exists()) info.add("Type: Ruby");
                if (new File(cwd, "Dockerfile").exists()) info.add("Container: Dockerfile");
                if (new File(cwd, "Makefile").exists()) info.add("Build: Makefile");

                if (info.isEmpty()) info.add("Type: unknown");
                return new ToolResult(true, String.join("\n", info), null);
            }
        };
    }
}
