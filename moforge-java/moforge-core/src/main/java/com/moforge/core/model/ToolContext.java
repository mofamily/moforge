package com.moforge.core.model;

import java.util.function.Function;

/**
 * 工具执行上下文 -- 传递给每个工具 handler 的环境信息。
 * <p>
 * - workspacePath: 项目根目录路径（所有文件操作限制在此目录内）
 * - sessionId:     会话标识
 * - requestApproval: 向用户请求批准的回调（Phase 3 实现交互式确认）
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public record ToolContext(
        String workspacePath,
        String sessionId,
        Function<String, Boolean> requestApproval
) {
    /**
     * 简化构造函数（默认自动批准）
     */
    public ToolContext(String workspacePath, String sessionId) {
        this(workspacePath, sessionId, msg -> true);
    }
}
