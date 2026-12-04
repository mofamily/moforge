package com.moforge.springai.tools.impl;

import com.moforge.springai.tools.*;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * 内置工具集（对齐 ai-tool-core / deepagent）：文件读、写、列目录、grep、受限命令执行。
 * <p>每个工具实现 Spring AI {@link ToolCallback}，由 {@link #tools(String)} 按会话的工作区根目录
 * 构造（根目录直接绑定进工具实例，确保 {@link PathGuard} 的路径守卫恒定生效），再统一交给
 * {@code ReactAgentFactory} 包一层 WS 广播。危险工具（run_command）标记 {@link Risk#DANGEROUS}，
 * 由任务规划层的 HITL 授权门控。</p>
 *
 * @author jizhen
 * @CreateDate: 2026/9/10 00:48
 * @Version: 1.0
 */
@Component
public class BuiltinToolsImpl implements BuiltinTools {

    /**
     * 返回绑定了工作区根目录的所有内置工具（基础实现，不含 WS 广播；广播由 AgentService 包装）。
     */
    public List<ToolCallback> tools(String workspaceRoot) {
        return List.of(
                new ReadFileTool(workspaceRoot),
                new WriteFileTool(workspaceRoot),
                new ListFilesTool(workspaceRoot),
                new GrepTool(workspaceRoot),
                new RunCommandTool(workspaceRoot)
        );
    }

    /**
     * 工具名 → 风险档。
     */
    public Risk riskOf(String name) {
        return switch (name) {
            case "run_command" -> Risk.DANGEROUS;
            case "write_file" -> Risk.RISKY;
            default -> Risk.SAFE;
        };
    }
}

