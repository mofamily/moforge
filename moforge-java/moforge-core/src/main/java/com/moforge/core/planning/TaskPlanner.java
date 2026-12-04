package com.moforge.core.planning;

import com.moforge.core.llm.LLMProvider;
import com.moforge.core.model.ChatChunk;
import com.moforge.core.model.ChatOptions;
import com.moforge.core.model.Message;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;

/**
 * 任务规划器 -- 使用 LLM 将任务分解为有序执行步骤。
 * <p>
 * 对应 TS 端 TaskPlanner，实现相同的 prompting 策略和降级逻辑。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class TaskPlanner {
    /**
     * 服务商。
     */

    private final LLMProvider provider;
    /**
     * JSON 对象映射器（ObjectMapper），用于结构体的序列化
     */
    private final ObjectMapper mapper = new ObjectMapper();

    /**
     * 构造任务规划器。
     *
     * @param provider 用于调用大模型的 LLM 提供方（负责把意图拆解为步骤）
     */
    public TaskPlanner(LLMProvider provider) {
        this.provider = provider;
    }

    /**
     * 将任务意图分解为有序、带依赖关系与风险标记的执行步骤。
     *
     * <p>调用 LLM 产出 JSON 步骤数组，逐一映射为 {@link PlanStep}，再组装成
     * {@link ExecutionPlan}（含总复杂度与预估耗时）。LLM 失败或返回非 JSON 时，
     * 降级到 {@link #fallbackPlan(TaskIntent)} 的单步兜底计划。</p>
     *
     * @param intent 由 {@link IntentAnalyzer} 产出的结构化任务意图
     * @return 可执行步骤组成的有序计划
     */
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
                    // LLM 未给序号时回退到数组下标 +1，保证 index 唯一有序
                    step.setIndex(s.has("index") ? s.get("index").asInt() : i + 1);
                    step.setDescription(s.has("description") ? s.get("description").asText() : "步骤 " + (i + 1));
                    step.setExpectedOutcome(step.getDescription());
                    // 缺省按最安全假设（safe），宁可低估风险也不误导执行器
                    step.setSafety(normalizeSafety(s.has("safety") ? s.get("safety").asText() : "safe"));
                    step.setComplexity(normalizeComplexity(s.has("complexity") ? s.get("complexity").asInt() : 3));
                    List<String> deps = new ArrayList<>();
                    if (s.has("dependencies")) {
                        for (JsonNode d : s.get("dependencies")) {
                            // 加前缀避免与显式依赖 ID 冲突，标记为规划器自动推导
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
                // 把语义化复杂度映射为数值权重：simple=3 / moderate=5 / complex=8
                plan.setTotalComplexity(steps.stream().mapToInt(s ->
                        switch (s.getComplexity()) {
                            case "simple" -> 3;
                            case "complex" -> 8;
                            default -> 5;
                        }).sum());
                // 粗估耗时：每步约 5 秒，仅作展示用，不参与执行决策
                plan.setEstimatedDuration((steps.size() * 5) + "s");
                return plan;
            }
        } catch (Exception e) {
            // fall through to fallback
        }

        return fallbackPlan(intent);
    }

    /**
     * 把 LLM 返回的安全等级文本归一化为内部枚举值。
     *
     * <p>映射：danger/dangerous → dangerous；caution/risky → risky；其余 → safe。</p>
     *
     * @param raw LLM 给出的原始安全等级字符串
     * @return 归一化后的 {@code "safe" | "risky" | "dangerous"}
     */
    private String normalizeSafety(String raw) {
        return switch (raw.toLowerCase()) {
            case "danger", "dangerous" -> "dangerous";
            case "caution", "risky" -> "risky";
            default -> "safe";
        };
    }

    /**
     * 把 LLM 预估的子步骤数（1-10）归并为复杂度档位。
     *
     * <p>阈值：≤3 → simple；4-7 → moderate；≥8 → complex。
     * 分界点的选择决定后续是否触发确认与拆分子任务。</p>
     *
     * @param c LLM 给出的预估子步骤数
     * @return {@code "simple" | "moderate" | "complex"}
     */
    private String normalizeComplexity(int c) {
        if (c <= 3) return "simple";
        if (c <= 7) return "moderate";
        return "complex";
    }

    /**
     * 降级计划：LLM 不可用或返回非预期内容时，把整个意图压成单个步骤。
     *
     * <p>退化为「一步到位」的计划，安全等级设为 risky（既不盲目信任也不全阻断），
     * 让上层仍能执行并提示用户确认。</p>
     *
     * @param intent 待规划的任务意图
     * @return 只含一个步骤的兜底执行计划
     */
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

    /**
     * 以阻塞方式调用 LLM 并收集完整文本响应（规划场景）。
     *
     * <p>同 {@link IntentAnalyzer} 的 chat：流式聚合文本，任何异常或超时返回空串，
     * 由 {@link #plan(TaskIntent)} 决定是否走降级计划。</p>
     *
     * @param prompt 发给 LLM 的提示词
     * @return LLM 的完整文本输出；失败或超时时返回空串
     */
    private String chat(String prompt) {
        CompletableFuture<String> future = new CompletableFuture<>();
        StringBuilder sb = new StringBuilder();
        Flow.Publisher<ChatChunk> publisher = provider.chat(
                List.of(new Message("user", prompt, null, null)),
                new ChatOptions(null, 1024, 0.7, null, false)
        );
        publisher.subscribe(new Flow.Subscriber<>() {
            /**
             * sub。
             */
            private Flow.Subscription sub;

            /**
             * on Subscribe。
             *
             * @param s s
             *
             * @return 无返回值
             */
            public void onSubscribe(Flow.Subscription s) {
                sub = s;
                sub.request(1);
            }

            /**
             * 执行 onNext 操作。
             * @param chunk chunk
             */
            public void onNext(ChatChunk chunk) {
                if (chunk.content() != null) sb.append(chunk.content());
                sub.request(1);
            }

            /**
             * on Error。
             *
             * @param t t
             *
             * @return 无返回值
             */
            public void onError(Throwable t) {
                future.completeExceptionally(t);
            }

            /**
             * on Complete。
             *
             * @return 无返回值
             */
            public void onComplete() {
                future.complete(sb.toString());
            }
        });
        try {
            return future.get(30, TimeUnit.SECONDS);
        } catch (Exception e) {
            return "";
        }
    }
}
