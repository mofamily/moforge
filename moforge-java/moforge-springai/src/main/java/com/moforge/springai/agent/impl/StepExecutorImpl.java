package com.moforge.springai.agent.impl;

import com.moforge.springai.agent.StepExecutor;
import com.alibaba.cloud.ai.graph.agent.ReactAgent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * 单步执行器：用 {@link ReactAgent} 的 ReAct 循环执行一个聚焦步骤，返回助手最终文本。
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Component
public class StepExecutorImpl implements StepExecutor {

    /**
     * 日志（SLF4J）。
     */
    private static final Logger log = LoggerFactory.getLogger(StepExecutor.class);

    /**
     * 执行单步：调用 {@link ReactAgent} 的 ReAct 循环，返回助手最终文本。
     *
     * <p>异常时返回错误文本（不抛出），避免打断整体规划链路。</p>
     *
     * @param agent         已装配好的 ReactAgent（绑定当前会话工具 / 技能 / RAG）
     * @param focusedPrompt 聚焦到当前步骤的提示文本
     * @return 助手最终文本；异常时返回以「步骤执行出错」开头的错误串（可能截断）
     */
    public String execute(ReactAgent agent, String focusedPrompt) {
        try {
            // Spring AI Alibaba 的 ReactAgent.call(String) 返回最终回答文本（String），
            // 并非 AssistantMessage —— 直接取用即可。
            String text = String.valueOf(agent.call(focusedPrompt));
            return text == null ? "" : text;
        } catch (Exception e) {
            log.warn("步骤执行异常: {}", e.getMessage());
            return "步骤执行出错: " + e.getMessage();
        }
    }
}
