package com.moforge.springai.agent;

import com.alibaba.cloud.ai.graph.agent.ReactAgent;

/**
 * StepExecutor 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface StepExecutor {

    String execute(ReactAgent agent, String focusedPrompt);
}
