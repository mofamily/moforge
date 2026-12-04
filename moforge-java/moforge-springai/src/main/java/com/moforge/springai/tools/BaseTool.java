package com.moforge.springai.tools;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.ai.chat.model.ToolContext;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;

/**
 * 工具基类：统一封装 Spring AI {@code ToolCallback} 的入参解析、异常兜底与字段取值辅助。
 * 各具体工具（读/写/列目录/grep/受限命令）继承此类，仅实现 name/description/inputSchema/run。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 17:43
 * @Version: 1.0
 */
public abstract class BaseTool implements ToolCallback {
    /**
     * JSON 解析器，用于解析工具入参。
     */
    protected final ObjectMapper mapper = new ObjectMapper();
    /**
     * 工作区根目录（构造时绑定，确保路径守卫恒定生效）。
     */
    protected final String root;

    /**
     * Base Tool。
     *
     * @param root root
     * @return 执行结果
     */
    public BaseTool(String root) {
        this.root = root;
    }

    abstract String name();

    abstract String description();

    abstract String inputSchema();

    /**
     * 运行。
     *
     * @param args args
     * @return 执行结果
     */
    abstract String run(JsonNode args) throws Exception;

    @Override
    public ToolDefinition getToolDefinition() {
        return ToolDefinition.builder()
                .name(name())
                .description(description())
                .inputSchema(inputSchema())
                .build();
    }

    @Override

    /**
     * call。
     *
     * @param toolInput tool Input
     *
     * @return 执行结果
     */
    public String call(String toolInput) {
        return call(toolInput, null);
    }

    @Override

    /**
     * call。
     *
     * @param toolInput tool Input
     * @param toolContext tool Context
     *
     * @return 执行结果
     */
    public String call(String toolInput, ToolContext toolContext) {
        try {
            JsonNode args = mapper.readTree(toolInput == null ? "{}" : toolInput);
            return run(args);
        } catch (SecurityException se) {
            return "SECURITY: " + se.getMessage();
        } catch (Exception e) {
            return "ERROR: " + e.getMessage();
        }
    }

    /**
     * 从入参取字符串字段，缺失或空时返回默认值。
     */
    protected String str(JsonNode args, String key, String dflt) {
        return args.has(key) && !args.get(key).isNull() ? args.get(key).asText() : dflt;
    }
}
