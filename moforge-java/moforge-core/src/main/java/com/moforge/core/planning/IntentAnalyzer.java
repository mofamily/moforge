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
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;

/**
 * 意图分析器 -- 使用 LLM 将用户输入分析为结构化任务意图。
 * <p>
 * 对应 TS 端 IntentAnalyzer，实现相同的 prompting 策略和降级逻辑。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class IntentAnalyzer {
    /**
     * 服务商。
     */

    private final LLMProvider provider;
    /**
     * JSON 对象映射器（ObjectMapper），用于结构体的序列化
     */
    private final ObjectMapper mapper = new ObjectMapper();

    /**
     * 构造意图分析器。
     *
     * @param provider 用于调用大模型的 LLM 提供方（负责把用户请求结构化）
     */
    public IntentAnalyzer(LLMProvider provider) {
        this.provider = provider;
    }

    /**
     * 分析用户消息，推断其任务意图（不带历史上下文）。
     *
     * <p>等价于 {@link #analyze(String, List)} 传入空上下文列表。</p>
     *
     * @param message 当前用户的输入文本
     * @return 结构化任务意图（LLM 解析失败时回退到基于关键词的降级意图）
     */
    public TaskIntent analyze(String message) {
        return analyze(message, Collections.emptyList());
    }

    /**
     * 分析用户消息，结合近期历史上下文推断结构化任务意图。
     *
     * <p>先拼接最近若干轮对话作为上下文，调用 LLM 输出 JSON 并解析为
     * {@link TaskIntent}；若 LLM 异常或返回非 JSON，则降级到
     * {@link #fallbackIntent(String)} 的关键词启发式结果，保证主流程不中断。</p>
     *
     * @param message         当前用户的输入文本
     * @param contextMessages 历史上下文消息（可为空），用于消歧与补全意图
     * @return 结构化任务意图
     */
    public TaskIntent analyze(String message, List<Message> contextMessages) {
        StringBuilder contextText = new StringBuilder();
        if (contextMessages != null && !contextMessages.isEmpty()) {
            // 只取最近 4 条消息，避免上下文过长稀释当前意图、拖慢 LLM
            int start = Math.max(0, contextMessages.size() - 4);
            for (int i = start; i < contextMessages.size(); i++) {
                Message m = contextMessages.get(i);
                if ("user".equals(m.role()) || "assistant".equals(m.role())) {
                    Object raw = m.content();
                    String content = raw instanceof String s ? s : (raw != null ? raw.toString() : "");
                    // 单条内容截断到 200 字，控制 prompt 体积
                    if (content.length() > 200) {
                        content = content.substring(0, 200);
                    }
                    contextText.append(m.role()).append(": ").append(content).append("\n");
                }
            }
        }
        String ctx = contextText.isEmpty() ? "无" : contextText.toString();

        String prompt = String.format("""
                分析以下用户请求，按JSON格式输出（仅输出JSON，不要其他内容）:
                {
                  "goal": "一句话描述目标",
                  "scope": {
                    "files": ["涉及的文件路径"],
                    "operations": ["操作类型: read/write/delete/search/run/install"],
                    "riskLevel": "low/medium/high"
                  },
                  "constraints": ["约束条件"],
                  "missingInfo": ["缺少的信息，用户未明确提供"]
                }
                
                历史上下文:
                %s
                
                用户请求: %s""", ctx, message);

        try {
            String content = chat(prompt);
            int start = content.indexOf('{');
            int end = content.lastIndexOf('}');
            if (start >= 0 && end > start) {
                JsonNode node = mapper.readTree(content.substring(start, end + 1));
                TaskIntent intent = new TaskIntent();
                intent.setGoal(node.has("goal") ? node.get("goal").asText() : message);
                JsonNode scope = node.get("scope");
                if (scope != null) {
                    TaskIntent.Scope s = new TaskIntent.Scope();
                    // LLM 未给出风险等级时默认 medium，走保守策略而非盲目乐观
                    s.setRiskLevel(scope.has("riskLevel") ? scope.get("riskLevel").asText() : "medium");
                    intent.setScope(s);
                    intent.setFiles(readStringList(scope, "files"));
                    intent.setOperations(readStringList(scope, "operations"));
                } else {
                    intent.setScope(new TaskIntent.Scope("medium", 1, ""));
                }
                intent.setConstraints(readStringList(node, "constraints"));
                intent.setMissingInfo(readStringList(node, "missingInfo"));
                return intent;
            }
        } catch (Exception e) {
            // fall through to fallback
        }

        return fallbackIntent(message);
    }

    /**
     * 从 JSON 节点中读取字符串数组字段。
     *
     * <p>字段缺失时返回空列表而非 null，便于上层统一处理。</p>
     *
     * @param parent 父 JSON 节点
     * @param field  要读取的数组字段名
     * @return 字段中的字符串列表（缺失则为空列表）
     */
    private List<String> readStringList(JsonNode parent, String field) {
        List<String> result = new ArrayList<>();
        if (parent.has(field)) {
            for (JsonNode item : parent.get(field)) {
                result.add(item.asText());
            }
        }
        return result;
    }

    /**
     * 降级意图推断：当 LLM 不可用或返回非预期内容时，用关键词启发式兜底。
     *
     * <p>保证即使没有模型也能产出一个可用的 {@link TaskIntent}，不阻断主流程。</p>
     *
     * @param message 用户消息（按小写做中英文关键词匹配）
     * @return 基于关键词推断的任务意图
     */
    private TaskIntent fallbackIntent(String message) {
        List<String> operations = new ArrayList<>();
        String lower = message.toLowerCase();
        if (containsAny(lower, "创建", "新建", "生成", "create", "new", "write")) operations.add("write");
        if (containsAny(lower, "读取", "查看", "read", "cat", "show")) operations.add("read");
        if (containsAny(lower, "删除", "移除", "delete", "remove", "rm")) operations.add("delete");
        if (containsAny(lower, "运行", "执行", "启动", "run", "start", "build")) operations.add("run");
        if (containsAny(lower, "搜索", "查找", "find", "search", "grep")) operations.add("search");

        // 含删除语义即视为高危动作，触发后续需确认的流程
        boolean isDangerous = operations.contains("delete");
        TaskIntent intent = new TaskIntent();
        intent.setGoal(message);
        // 危险操作直接 high；否则 medium，避免对未知意图过于乐观
        intent.setScope(new TaskIntent.Scope(isDangerous ? "high" : "medium", operations.size(), ""));
        intent.setFiles(Collections.emptyList());
        intent.setOperations(operations.isEmpty() ? List.of("read", "write") : operations);
        intent.setConstraints(Collections.emptyList());
        intent.setMissingInfo(Collections.emptyList());
        return intent;
    }

    /**
     * 判断文本是否包含任一关键词。
     *
     * @param text     待匹配文本
     * @param keywords 关键词列表（空时恒为 false）
     * @return 只要命中一个关键词即返回 true
     */
    private boolean containsAny(String text, String... keywords) {
        for (String kw : keywords) {
            if (text.contains(kw)) return true;
        }
        return false;
    }

    /**
     * 以阻塞方式调用 LLM 并收集完整文本响应。
     *
     * <p>通过响应式 Publisher 流式接收 {@link ChatChunk}，拼接为整段文本后返回。
     * 任何异常（含超时）都被吞掉并返回空串，交由上层决定是否降级。</p>
     *
     * @param prompt 发给 LLM 的提示词
     * @return LLM 的完整文本输出；失败或超时时返回空串
     */
    private String chat(String prompt) {
        CompletableFuture<String> future = new CompletableFuture<>();
        StringBuilder sb = new StringBuilder();
        Flow.Publisher<ChatChunk> publisher = provider.chat(
                List.of(new Message("user", prompt, null, null)),
                new ChatOptions(null, 512, 0.7, null, false)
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
            // 30s 硬超时：避免 LLM 卡死导致整个分析流程挂起
            return future.get(30, TimeUnit.SECONDS);
        } catch (Exception e) {
            return "";
        }
    }
}
