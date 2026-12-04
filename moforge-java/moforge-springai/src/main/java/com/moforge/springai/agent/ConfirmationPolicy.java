package com.moforge.springai.agent;

/**
 * ConfirmationPolicy 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface ConfirmationPolicy {

    boolean needsApproval(PlanStep step);
}
