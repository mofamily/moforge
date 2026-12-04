package com.moforge.springai.agent.impl;

import com.moforge.springai.agent.PlanStep;
import com.moforge.springai.agent.TaskPlanner;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 任务规划：把用户目标拆成嵌套步骤并拍平为有序 {@link PlanStep} 列表（对齐 deepagent TaskPlanner）。
 * <p>用 ChatClient 让 LLM 输出 JSON 步骤树，再递归拍平为带 depth/path/parentStepId 的线性步骤，
 * 供前端嵌套渲染。解析失败时回退为单步。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Component
public class TaskPlannerImpl implements TaskPlanner {

    /**
     * 从 LLM 输出中抽取 JSON 数组片段的正则（允许跨行）。
     */
    private static final Pattern JSON_ARRAY = Pattern.compile("\\[.*]", Pattern.DOTALL);
    /**
     * JSON 解析器（用于读取步骤树）。
     */
    private final ObjectMapper objectMapper = new ObjectMapper();

    /**
     * 把用户目标拆为有序、带层级的步骤列表。
     *
     * <p>先让 LLM 输出 JSON 步骤树，解析失败或为空时回退为单步。</p>
     *
     * @param chatModel 当前聊天模型
     * @param userGoal  用户目标（不可为 null）
     * @param maxSteps  最大步骤数（含嵌套拍平后；达到即截断）
     * @return 线性步骤列表（至少含一个兜底步骤）
     */
    public List<PlanStep> plan(ChatModel chatModel, String userGoal, int maxSteps) {
        String json = this.askPlan(chatModel, userGoal);
        List<PlanStep> steps = this.tryParse(json, maxSteps);
        if (steps.isEmpty()) {
            // 单步兜底
            PlanStep s = new PlanStep("0", "处理请求", userGoal, "simple", 0, "0", "");
            steps.add(s);
        }
        return steps;
    }

    /**
     * ask Plan。
     *
     * @param chatModel chat Model
     * @param userGoal  user Goal
     * @return 执行结果
     */
    private String askPlan(ChatModel chatModel, String userGoal) {
        String sys = "你是任务规划器。把用户请求拆成有序步骤。只输出一个严格 JSON 数组，"
                + "每项格式：{\"title\":\"步骤标题\",\"description\":\"步骤说明\","
                + "\"complexity\":\"simple|moderate|complex\",\"children\":[可选的同结构子步骤]}。"
                + "不要输出任何解释或代码围栏。";
        try {
            ChatClient client = ChatClient.builder(chatModel).build();
            return client.prompt().system(sys).user("用户请求：" + userGoal).call().content();
        } catch (Exception e) {
            return "[]";
        }
    }

    /**
     * 执行 tryParse 操作。
     *
     * @param json     json
     * @param maxSteps maxSteps
     * @return List<PlanStep> 结果
     */

    @SuppressWarnings("unchecked")
    private List<PlanStep> tryParse(String json, int maxSteps) {
        try {
            Matcher m = JSON_ARRAY.matcher(json == null ? "" : json);
            if (m.find()) {
                String arr = m.group();
                List<Map<String, Object>> roots = objectMapper.readValue(arr, new TypeReference<>() {
                });
                List<PlanStep> out = new ArrayList<>();
                flatten(roots, 0, "", out, maxSteps);
                return out;
            }
        } catch (Exception ignored) {
            // 解析失败回退单步
        }
        return new ArrayList<>();
    }

    @SuppressWarnings("unchecked")

    /**
     * 扁平化。
     *
     * @param String String
     * @param nodes nodes
     * @param depth depth
     * @param parentPath parent Path
     * @param out out
     * @param maxSteps max Steps
     *
     * @return 无返回值
     */
    private void flatten(List<Map<String, Object>> nodes, int depth, String parentPath,
                         List<PlanStep> out, int maxSteps) {
        int idx = 0;
        for (Map<String, Object> node : nodes) {
            if (out.size() >= maxSteps) {
                return;
            }
            String path = parentPath.isEmpty() ? String.valueOf(idx) : parentPath + "." + idx;
            String title = this.str(node, "title", "步骤" + path);
            String description = this.str(node, "description", title);
            String complexity = this.str(node, "complexity", "moderate");
            if (!List.of("simple", "moderate", "complex").contains(complexity)) {
                complexity = "moderate";
            }
            PlanStep step = new PlanStep(path, title, description, complexity, depth, path,
                    parentPath.isEmpty() ? "" : parentPath);
            out.add(step);
            Object children = node.get("children");
            if (children instanceof List<?> && !((List<?>) children).isEmpty()) {
                flatten((List<Map<String, Object>>) children, depth + 1, path, out, maxSteps);
            }
            idx++;
        }
    }

    /**
     * 执行 str 操作。
     *
     * @param m    m
     * @param key  键
     * @param dflt dflt
     * @return String 结果
     */

    private String str(Map<String, Object> m, String key, String dflt) {
        Object v = m.get(key);
        return v == null ? dflt : String.valueOf(v);
    }
}
