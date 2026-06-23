package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.util.*;

/**
 * 工具注册表 -- 管理所有可被 AI Agent 调用的工具。
 *
 * 功能：
 * 1. 注册工具（启动时加载所有可用工具）
 * 2. 获取工具定义（发送给 LLM 作为 tools 参数）
 * 3. 执行工具调用（根据 LLM 返回的工具名查找并执行）
 *
 * 类比：Spring 的 ApplicationContext，按名查找 Bean 并调用。
 */
public class ToolRegistry {

    private final Map<String, Tool> tools = new LinkedHashMap<>();

    /**
     * 注册一个工具
     */
    public void register(Tool tool) {
        String name = tool.definition().function().name();
        if (tools.containsKey(name)) {
            throw new IllegalArgumentException("工具 \"" + name + "\" 已经注册过了");
        }
        tools.put(name, tool);
    }

    /**
     * 批量注册工具
     */
    public void registerAll(List<Tool> toolList) {
        for (Tool tool : toolList) {
            register(tool);
        }
    }

    /**
     * 获取所有工具的 LLM 兼容定义列表
     */
    public List<ToolDefinition> getDefinitions() {
        List<ToolDefinition> defs = new ArrayList<>();
        for (Tool tool : tools.values()) {
            defs.add(tool.definition());
        }
        return defs;
    }

    /**
     * 获取指定工具
     */
    public Tool get(String name) {
        return tools.get(name);
    }

    /**
     * 执行一个工具调用
     *
     * @param name    工具名
     * @param params  参数（LLM 生成的 JSON 参数）
     * @param context 执行上下文
     * @return 执行结果
     */
    public ToolResult execute(String name, Map<String, Object> params, ToolContext context) {
        Tool tool = tools.get(name);
        if (tool == null) {
            return new ToolResult(false, "", "未知工具: \"" + name + "\"");
        }

        // 需要批准的操作用户确认
        if (tool.requiresApproval()) {
            // Phase 2: 默认自动批准
            // Phase 3: 交互式确认
        }

        try {
            return tool.execute(params, context);
        } catch (Exception e) {
            return new ToolResult(false, "", "工具 \"" + name + "\" 执行失败: " + e.getMessage());
        }
    }

    /**
     * 列出所有已注册的工具名
     */
    public List<String> listNames() {
        return new ArrayList<>(tools.keySet());
    }

    /**
     * 已注册工具数量
     */
    public int size() {
        return tools.size();
    }
}
