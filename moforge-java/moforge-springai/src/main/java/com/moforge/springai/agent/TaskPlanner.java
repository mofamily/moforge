package com.moforge.springai.agent;

import org.springframework.ai.chat.model.ChatModel;

import java.util.List;

/**
 * TaskPlanner 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface TaskPlanner {

    List<PlanStep> plan(ChatModel chatModel, String userGoal, int maxSteps);
}
