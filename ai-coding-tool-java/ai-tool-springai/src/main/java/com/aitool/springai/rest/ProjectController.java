package com.aitool.springai.rest;

import com.aitool.springai.config.ConfigService;
import com.aitool.springai.tools.PathGuard;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 项目 / 文件 / 目录接口（对齐 Python deepagent app/routes/project.py 与前端契约）。
 * <p>所有文件操作都经 {@link PathGuard#resolveWithinRoot} 做路径穿越防护（等价 TS 端 F1 修复）。
 * workspaceId → 物理根目录：优先取 WorkspaceInfo.path，否则回退默认工作目录。</p>
 
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
*/
@RestController
@RequestMapping("/api/project")
public class ProjectController {

    /** 目录树构建时默认忽略的目录名集合（不展开、不列出）。 */
    private static final Set<String> DEFAULT_IGNORE_DIRS = Set.of(
            ".git", "node_modules", "__pycache__", ".venv", "venv",
            ".idea", ".vscode", "dist", "build", "target", ".workbuddy");
    /** 目录树最大展开深度（防止过深）。 */
    private static final int MAX_TREE_DEPTH = 4;

    /** 配置服务：读取默认工作区根。 */
    private final ConfigService configService;
    /** 工作区服务：按 workspaceId 解析物理根目录。 */
    private final WorkspaceService workspaceService;

    public ProjectController(ConfigService configService, WorkspaceService workspaceService) {
        this.configService = configService;
        this.workspaceService = workspaceService;
    }

    /**
     * 解析 workspaceId 对应的物理根目录：优先取工作区注册表的 path，否则回退配置的工作区根，
     * 再回退默认 {@code ~/ai-coding-tool-workspace}；结果规范化并取绝对路径。
     *
     * @param workspaceId 工作区 ID（可空）
     * @return 规范化后的根目录绝对路径
     */
    private Path resolveRoot(String workspaceId) {
        if (workspaceId != null && !workspaceId.isBlank()) {
            WorkspaceService.WorkspaceInfo w = workspaceService.get(workspaceId);
            if (w != null && w.path != null && !w.path.isBlank()) {
                return Paths.get(w.path).toAbsolutePath().normalize();
            }
        }
        String cfg = configService.getConfig().getWorkspaceRoot();
        if (cfg != null && !cfg.isBlank()) {
            return Paths.get(cfg).toAbsolutePath().normalize();
        }
        return Paths.get(ConfigService.expandHome("~/ai-coding-tool-workspace")).toAbsolutePath().normalize();
    }

    /**
     * 返回默认工作区根目录及其是否存在（前端未指定 workspaceId 时使用）。
     *
     * @return 含 path / exists / suggested / source 的信息
     */
    @GetMapping("/default-workspace")
    public Map<String, Object> defaultWorkspace() {
        Path p = resolveRoot("");
        boolean exists = Files.isDirectory(p);
        return Map.of("path", p.toString(), "exists", exists, "suggested", p.toString(), "source", "default");
    }

    /**
     * 初始化工作区：解析根目录、读取目录树，返回 rootPath / name / type / files。
     *
     * @param workspaceId 工作区 ID（可空）
     * @param path        显式路径（优先级高于 workspaceId 与默认根）
     * @return 工作区初始化信息
     */
    @PostMapping("/init")
    public Map<String, Object> init(@RequestParam(required = false) String workspaceId,
                                   @RequestParam(required = false) String path) {
        Path root = (path != null && !path.isBlank()) ? Paths.get(path).toAbsolutePath().normalize() : resolveRoot(workspaceId);
        String name = root.getFileName() == null ? "workspace" : root.getFileName().toString();
        String type = Files.isDirectory(root) ? "directory" : "unknown";
        List<TreeNode> files = Files.isDirectory(root) ? listTree(root, "", MAX_TREE_DEPTH) : List.of();
        return Map.of("rootPath", root.toString(), "name", name, "type", type, "files", files);
    }

    /**
     * 查询工作区信息（根路径、名称、类型：git / directory / unknown）。
     *
     * @param workspaceId 工作区 ID（可空）
     * @return 工作区信息
     */
    @GetMapping("/info")
    public Map<String, Object> info(@RequestParam(required = false) String workspaceId) {
        Path root = resolveRoot(workspaceId);
        if (!Files.exists(root)) {
            return Map.of("rootPath", "", "name", "", "type", "unknown");
        }
        boolean isGit = Files.isDirectory(root.resolve(".git"));
        return Map.of("rootPath", root.toString(), "name",
                (root.getFileName() == null ? "" : root.getFileName().toString()),
                "type", isGit ? "git" : "directory");
    }

    /**
     * 返回工作区目录树（受 MAX_TREE_DEPTH 限制，忽略 DEFAULT_IGNORE_DIRS）。
     *
     * @param workspaceId 工作区 ID（可空）
     * @return 目录树节点列表
     */
    @GetMapping("/files")
    public List<TreeNode> files(@RequestParam(required = false) String workspaceId) {
        Path root = resolveRoot(workspaceId);
        if (!Files.isDirectory(root)) {
            return List.of();
        }
        return listTree(root, "", MAX_TREE_DEPTH);
    }

    /**
     * 读取单个文件内容（经路径守卫，防止越权读取）。
     *
     * @param path        文件相对/绝对路径
     * @param workspaceId 工作区 ID（可空）
     * @return 含 path / content 或 error 的信息
     */
    @GetMapping("/file")
    public Map<String, Object> getFile(@RequestParam String path,
                                       @RequestParam(required = false) String workspaceId) {
        Path root = resolveRoot(workspaceId);
        Path p = PathGuard.resolveWithinRoot(root.toString(), path);
        if (!Files.isRegularFile(p)) {
            return Map.of("path", path, "content", "", "error", "file not found");
        }
        try {
            return Map.of("path", path, "content", Files.readString(p));
        } catch (IOException e) {
            return Map.of("path", path, "content", "", "error", e.getMessage());
        }
    }

    /**
     * 写入文件内容（经路径守卫；父目录自动创建）。
     *
     * @param body 含 path / content / workspaceId 的请求体
     * @return 含 path / saved 或 ok=false 与 error 的信息
     */
    @PutMapping("/file")
    public Map<String, Object> putFile(@RequestBody Map<String, Object> body) {
        String path = (String) body.get("path");
        Object contentObj = body.get("content");
        String content = contentObj == null ? "" : String.valueOf(contentObj);
        String workspaceId = (String) body.get("workspaceId");
        if (path == null || path.isBlank()) {
            return Map.of("ok", false, "error", "path required");
        }
        Path root = resolveRoot(workspaceId);
        Path p = PathGuard.resolveWithinRoot(root.toString(), path);
        try {
            Files.createDirectories(p.getParent());
            Files.writeString(p, content);
            return Map.of("path", path, "saved", true);
        } catch (SecurityException se) {
            return Map.of("ok", false, "error", "path traversal denied");
        } catch (IOException e) {
            return Map.of("ok", false, "error", e.getMessage());
        }
    }

    /**
     * 列出工作区某目录下的子目录（含 parent / current 相对路径，供前端目录导航）。
     *
     * @param path        相对目录（可空，默认根）
     * @param workspaceId 工作区 ID（可空）
     * @return 含 dirs / parent / current 的信息
     */
    @GetMapping("/dirs")
    public Map<String, Object> dirs(@RequestParam(required = false) String path,
                                   @RequestParam(required = false) String workspaceId) {
        Path root = resolveRoot(workspaceId);
        Path base;
        try {
            base = PathGuard.resolveWithinRoot(root.toString(), (path == null || path.isBlank()) ? "." : path);
        } catch (SecurityException se) {
            base = root;
        }
        if (!Files.isDirectory(base)) {
            return Map.of("dirs", List.of(), "parent", "", "current", "");
        }
        List<Map<String, String>> dirs = new ArrayList<>();
        try (var stream = Files.list(base)) {
            stream.sorted((a, b) -> a.getFileName().toString().compareToIgnoreCase(b.getFileName().toString()))
                    .filter(Files::isDirectory)
                    .forEach(d -> dirs.add(Map.of(
                            "name", d.getFileName().toString(),
                            "path", root.relativize(d).toString().replace(java.io.File.separator, "/"))));
        } catch (IOException ignored) {
            // 跳过
        }
        String parent = base.equals(root) ? "" : root.relativize(base.getParent()).toString().replace(java.io.File.separator, "/");
        String current = root.relativize(base).toString().replace(java.io.File.separator, "/");
        return Map.of("dirs", dirs, "parent", parent, "current", current);
    }

    /**
     * 在工作区内新建目录（经路径守卫；已存在返回错误）。
     *
     * @param body 含 path（相对目录）/ name（新目录名）/ workspaceId 的请求体
     * @return 含 path / ok 或 ok=false 与 error 的信息
     */
    @PostMapping("/mkdir")
    public Map<String, Object> mkdir(@RequestBody Map<String, Object> body) {
        String path = (String) body.get("path");
        String name = (String) body.get("name");
        String workspaceId = (String) body.get("workspaceId");
        if (name == null || name.isBlank()) {
            return Map.of("ok", false, "error", "name required");
        }
        Path root = resolveRoot(workspaceId);
        Path base = PathGuard.resolveWithinRoot(root.toString(), (path == null || path.isBlank()) ? "." : path);
        Path newPath = base.resolve(name);
        try {
            if (Files.exists(newPath)) {
                return Map.of("ok", false, "error", "already exists");
            }
            Files.createDirectories(newPath);
            return Map.of("path", root.relativize(newPath).toString().replace(java.io.File.separator, "/"), "ok", true);
        } catch (SecurityException se) {
            return Map.of("ok", false, "error", "path traversal denied");
        } catch (IOException e) {
            return Map.of("ok", false, "error", e.getMessage());
        }
    }

    // ===== 目录树构建（对齐 deepagent list_tree 节点形状） =====

    /** 前端文件树节点：目录含 children，文件不含。 */
    public static class TreeNode {
        public String path;
        public String name;
        public String type;
        public boolean expanded;
        public List<TreeNode> children;
    }

    /**
     * 递归构建目录树：目录在前、文件在后，忽略 DEFAULT_IGNORE_DIRS，深度受 maxDepth 限制。
     *
     * @param root     根目录
     * @param rel      当前相对路径（空串表示根层）
     * @param maxDepth 最大展开深度
     * @return 目录树节点列表
     */
    private List<TreeNode> listTree(Path root, String rel, int maxDepth) {
        Path base = rel.isBlank() ? root : root.resolve(rel);
        if (!Files.isDirectory(base)) {
            return List.of();
        }
        int depth = rel.isBlank() ? 0 : rel.split("/").length;
        List<TreeNode> out = new ArrayList<>();
        try (var stream = Files.list(base)) {
            stream.sorted((a, b) -> {
                boolean da = Files.isDirectory(a), db = Files.isDirectory(b);
                if (da != db) {
                    return da ? -1 : 1; // 目录在前
                }
                return a.getFileName().toString().compareToIgnoreCase(b.getFileName().toString());
            }).forEach(e -> {
                String n = e.getFileName().toString();
                if (DEFAULT_IGNORE_DIRS.contains(n)) {
                    return;
                }
                String nodeRel = rel.isBlank() ? n : rel + "/" + n;
                if (Files.isDirectory(e)) {
                    TreeNode node = new TreeNode();
                    node.path = nodeRel;
                    node.name = n;
                    node.type = "directory";
                    node.expanded = false;
                    node.children = depth < maxDepth ? listTree(root, nodeRel, maxDepth) : List.of();
                    out.add(node);
                } else {
                    TreeNode node = new TreeNode();
                    node.path = nodeRel;
                    node.name = n;
                    node.type = "file";
                    out.add(node);
                }
            });
        } catch (IOException ignored) {
            // 跳过不可读目录
        }
        return out;
    }
}
