package com.aitool.core.planning;

import com.aitool.core.llm.LLMProvider;
import com.aitool.core.model.ChatChunk;
import com.aitool.core.model.Message;
import com.aitool.core.model.ChatOptions;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;

import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;

/**
 * 任务规划器 -- 使用 LLM 将任务分解为有序执行步骤。
 *
 * 对应 TS 端 TaskPlanner，实现相同的 prompting 策略和降级逻辑。
 */
public class TaskPlanner {

    private final LLMProvider provider;
    private final ObjectMapper mapper = new ObjectMapper();

    public TaskPlanner(LLMProvider provider) {
        this.provider = provider;
    }

    public ExecutionPlan plan(TaskIntent intent) {
        String constraints = intent.getConstraints() != null && !intent.getConstraints().isEmpty()
            ? String.join(", ", intent.getConstraints()) : "无";

        String prompt = String.format("""
            将以下任务分解为有序执行步骤，每个步骤包含:
            - description: 步骤描述（中文）
            - 安全等级: "safe"(只读操作/搜索), "caution"(写文件/执行脚本), "danger"(删除文件/系统操作)
            - complexity: 预估子步骤数(1-10)
            - dependencies: 依赖的步骤序号列表(从1开始)，无依赖则为空数组

            任务目标: %s
            约束条件: %s

            以JSON输出（仅输出JSON数组）:
            [{
              "index": 1,
              "description": "步骤描述",
              "safety": "safe/caution/danger",
              "complexity": 3,
              "dependencies": []
            }]
            """, intent.getGoal(), constraints);

        try {
            String content = chat(prompt);
            int start = content.indexOf('[');
            int end = content.lastIndexOf(']');
            if (start >= 0 && end > start) {
                JsonNode array = mapper.readTree(content.substring(start, end + 1));
                List<PlanStep> steps = new ArrayList<>();
                for (int i = 0; i < array.size(); i++) {
                    JsonNode s = array.get(i);
                    PlanStep step = new PlanStep();
                    step.setId(UUID.randomUUID().toString());
                    step.setIndex(s.has("index") ? s.get("index").asInt() : i + 1);
                    step.setDescription(s.has("description") ? s.get("description").asText() : "步骤 " + (i + 1));
                    step.setExpectedOutcome(step.getDescription());
                    step.setSafety(normalizeSafety(s.has("safety") ? s.get("safety").asText() : "safe"));
                    step.setComplexity(normalizeComplexity(s.has("complexity") ? s.get("complexity").asInt() : 3));
                    List<String> deps = new ArrayList<>();
                    if (s.has("dependencies")) {
                        for (JsonNode d : s.get("dependencies")) {
                            deps.add("auto-dep-" + d.asText());
                        }
                    }
                    step.setDependencies(deps);
                    step.setStatus("pending");
                    steps.add(step);
                }

                ExecutionPlan plan = new ExecutionPlan();
                plan.setId(UUID.randomUUID().toString());
                plan.setSteps(steps);
                plan.setTotalComplexity(steps.stream().mapToInt(s ->
                    switch (s.getComplexity()) {
                        case "simple" -> 3;
                        case "complex" -> 8;
                        default -> 5;
                    }).sum());
                plan.setEstimatedDuration((steps.size() * 5) + "s");
                return plan;
            }
        } catch (Exception e) {
            // fall through to fallback
        }

        return fallbackPlan(intent);
    }

    private String normalizeSafety(String raw) {
        return switch (raw.toLowerCase()) {
            case "danger", "dangerous" -> "dangerous";
            case "caution", "risky" -> "risky";
            default -> "safe";
        };
    }

    private String normalizeComplexity(int c) {
        if (c <= 3) return "simple";
        if (c <= 7) return "moderate";
        return "complex";
    }

    private ExecutionPlan fallbackPlan(TaskIntent intent) {
        ExecutionPlan plan = new ExecutionPlan();
        plan.setId(UUID.randomUUID().toString());
        PlanStep step = new PlanStep();
        step.setId(UUID.randomUUID().toString());
        step.setIndex(1);
        step.setDescription(intent.getGoal());
        step.setExpectedOutcome(intent.getGoal());
        step.setSafety("risky");
        step.setComplexity("moderate");
        step.setDependencies(Collections.emptyList());
        step.setStatus("pending");
        plan.setSteps(List.of(step));
        plan.setTotalComplexity(5);
        plan.setEstimatedDuration("30s");
        return plan;
    }

    private String chat(String prompt) {
        CompletableFuture<String> future = new CompletableFuture<>();
        StringBuilder sb = new StringBuilder();
        Flow.Publisher<ChatChunk> publisher = provider.chat(
            List.of(new Message("user", prompt, null, null)),
            new ChatOptions(null, 1024, 0.7, null, false)
        );
        publisher.subscribe(new Flow.Subscriber<>() {
            private Flow.Subscription sub;
            public void onSubscribe(Flow.Subscription s) { sub = s; sub.request(1); }
            public void onNext(ChatChunk chunk) {
                if (chunk.content() != null) sb.append(chunk.content());
                sub.request(1);
            }
            public void onError(Throwable t) { future.completeExceptionally(t); }
            public void onComplete() { future.complete(sb.toString()); }
        });
        try {
            return future.get(30, java.util.concurrent.TimeUnit.SECONDS);
        } catch (Exception e) {
            return "";
        }
    }
}
