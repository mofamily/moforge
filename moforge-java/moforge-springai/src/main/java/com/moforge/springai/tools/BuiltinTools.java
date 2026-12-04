package com.moforge.springai.tools;

import org.springframework.ai.tool.ToolCallback;

import java.util.List;

/**
 * BuiltinTools 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/18 19:20
 * @Version: 1.0
 */
public interface BuiltinTools {

    List<ToolCallback> tools(String workspaceRoot);

    Risk riskOf(String name);
}
