package com.moforge.core.tools;

/**
 * 工具执行确认回调接口
 * <p>
 * 当工具标记为 requiresApproval 时，
 * Agent 在执行前调用此接口等待用户确认。
 * <p>
 * 返回 true 表示批准执行，false 表示拒绝。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
@FunctionalInterface
public interface ConfirmationCallback {
    /**
     * 在执行需要批准的工具前，由 Agent 调用以等待用户决策。
     *
     * @param toolName 待执行的工具名
     * @param message  展示给用户的确认说明（含工具名与参数摘要）
     * @return true 表示用户批准执行，false 表示拒绝（工具不会被执行）
     */
    boolean requestApproval(String toolName, String message);
}
