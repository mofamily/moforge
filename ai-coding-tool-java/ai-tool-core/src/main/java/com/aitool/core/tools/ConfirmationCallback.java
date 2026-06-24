package com.aitool.core.tools;

/**
 * 工具执行确认回调接口
 *
 * 当工具标记为 requiresApproval 时，
 * Agent 在执行前调用此接口等待用户确认。
 *
 * 返回 true 表示批准执行，false 表示拒绝。
 */
@FunctionalInterface
public interface ConfirmationCallback {
    boolean requestApproval(String toolName, String message);
}
