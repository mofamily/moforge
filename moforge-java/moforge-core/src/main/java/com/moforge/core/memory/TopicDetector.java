package com.moforge.core.memory;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 主题检测器 — 基于关键词规则将消息归类到预定义主题。
 *
 * <p>不依赖 LLM，离线可用。用途：线程分组（ThreadManager）与记忆检索
 * （MemoryRetriever）的主题过滤。规则与 ContextComposer 的 TOPIC_KEYWORDS 保持一致。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public class TopicDetector {
    /**
     * 用于话题/主题识别的关键词集合（辅助会话话题摘要）
     */

    @SuppressWarnings("serial")
    private static final Map<String, List<String>> TOPIC_KEYWORDS = new HashMap<>() {{
        put("工具扩展", List.of("tool", "工具", "createTool", "ToolRegistry", "register"));
        put("代码生成", List.of("generate", "生成", "codegen", "template", "skeleton"));
        put("API集成", List.of("api", "endpoint", "route", "controller", "REST"));
        put("数据库", List.of("database", "sql", "orm", "migration", "jdbc"));
        put("前端开发", List.of("component", "组件", "render", "state", "props", "vite"));
        put("安全修复", List.of("security", "安全", "credential", "filter", "block"));
        put("测试", List.of("test", "测试", "assert", "mock", "junit"));
        put("构建部署", List.of("build", "构建", "deploy", "部署", "package", "docker"));
        put("文档", List.of("doc", "文档", "readme", "wiki", "spec"));
        put("配置", List.of("config", "配置", "settings", "env", "properties"));
        put("Bug修复", List.of("bug", "fix", "修复", "error", "crash", "null"));
        put("重构", List.of("refactor", "重构", "cleanup", "simplify", "extract"));
    }};

    /**
     * 检测消息主题；无命中返回「通用讨论」。
     */
    public String detect(String text) {
        if (text == null || text.isEmpty()) return "通用讨论";
        String lower = text.toLowerCase();
        for (Map.Entry<String, List<String>> e : TOPIC_KEYWORDS.entrySet()) {
            for (String kw : e.getValue()) {
                if (lower.contains(kw.toLowerCase())) return e.getKey();
            }
        }
        return "通用讨论";
    }

    /**
     * 返回所有已知主题（供调试/展示）。
     */
    public List<String> topics() {
        return new ArrayList<>(TOPIC_KEYWORDS.keySet());
    }
}
