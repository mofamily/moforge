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
 * 意图分析器 -- 使用 LLM 将用户输入分析为结构化任务意图。
 *
 * 对应 TS 端 IntentAnalyzer，实现相同的 prompting 策略和降级逻辑。
 */
public class IntentAnalyzer {

    private final LLMProvider provider;
    private final ObjectMapper mapper = new ObjectMapper();

    public IntentAnalyzer(LLMProvider provider) {
        this.provider = provider;
    }

    public TaskIntent analyze(String message) {
        return analyze(message, Collections.emptyList());
    }

    public TaskIntent analyze(String message, List<Message> contextMessages) {
        StringBuilder contextText = new StringBuilder();
        if (contextMessages != null && !contextMessages.isEmpty()) {
            int start = Math.max(0, contextMessages.size() - 4);
            for (int i = start; i < contextMessages.size(); i++) {
                Message m = contextMessages.get(i);
                if ("user".equals(m.role()) || "assistant".equals(m.role())) {
                    Object raw = m.content();
                    String content = raw instanceof String s ? s : (raw != null ? raw.toString() : "");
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

    private List<String> readStringList(JsonNode parent, String field) {
        List<String> result = new ArrayList<>();
        if (parent.has(field)) {
            for (JsonNode item : parent.get(field)) {
                result.add(item.asText());
            }
        }
        return result;
    }

    private TaskIntent fallbackIntent(String message) {
        List<String> operations = new ArrayList<>();
        String lower = message.toLowerCase();
        if (containsAny(lower, "创建", "新建", "生成", "create", "new", "write")) operations.add("write");
        if (containsAny(lower, "读取", "查看", "read", "cat", "show")) operations.add("read");
        if (containsAny(lower, "删除", "移除", "delete", "remove", "rm")) operations.add("delete");
        if (containsAny(lower, "运行", "执行", "启动", "run", "start", "build")) operations.add("run");
        if (containsAny(lower, "搜索", "查找", "find", "search", "grep")) operations.add("search");

        boolean isDangerous = operations.contains("delete");
        TaskIntent intent = new TaskIntent();
        intent.setGoal(message);
        intent.setScope(new TaskIntent.Scope(isDangerous ? "high" : "medium", operations.size(), ""));
        intent.setFiles(Collections.emptyList());
        intent.setOperations(operations.isEmpty() ? List.of("read", "write") : operations);
        intent.setConstraints(Collections.emptyList());
        intent.setMissingInfo(Collections.emptyList());
        return intent;
    }

    private boolean containsAny(String text, String... keywords) {
        for (String kw : keywords) {
            if (text.contains(kw)) return true;
        }
        return false;
    }

    private String chat(String prompt) {
        CompletableFuture<String> future = new CompletableFuture<>();
        StringBuilder sb = new StringBuilder();
        Flow.Publisher<ChatChunk> publisher = provider.chat(
            List.of(new Message("user", prompt, null, null)),
            new ChatOptions(null, 512, 0.7, null, false)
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
