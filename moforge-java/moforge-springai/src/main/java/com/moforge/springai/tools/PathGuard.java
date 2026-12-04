package com.moforge.springai.tools;

import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * 路径安全守卫：确保工具只能访问工作区根目录以内，防止越权读写（对齐 TS 端 F1 路径防护）。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
public final class PathGuard {

    /**
     * Path Guard。
     */
    private PathGuard() {
    }

    /**
     * 将相对/绝对路径解析到 root 之内，返回规范绝对路径。
     *
     * @throws SecurityException 当路径试图逃出 root（如 {@code ../} 越界、或绝对路径不在 root 内）。
     */
    public static Path resolveWithinRoot(String root, String input) {
        if (root == null || root.isBlank()) {
            // 无根目录约束时，仅做基础规范化（仍建议前端总是传 workspaceDir）
            return Paths.get(input).normalize();
        }
        Path base = Paths.get(root).toAbsolutePath().normalize();
        Path resolved = base.resolve(Paths.get(input)).normalize();
        if (!resolved.startsWith(base)) {
            throw new SecurityException("路径越权：'" + input + "' 不在工作区 " + base + " 之内");
        }
        return resolved;
    }
}
