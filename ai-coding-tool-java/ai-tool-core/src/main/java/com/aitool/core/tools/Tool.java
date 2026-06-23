package com.aitool.core.tools;

import com.aitool.core.model.*;

import java.util.Map;

/**
 * 工具接口 -- 每个可被 LLM 调用的工具都实现此接口。
 *
 * - definition():      返回工具定义（名称、描述、参数 Schema），发送给 LLM
 * - riskLevel():       风险级别，用于权限控制
 * - requiresApproval(): 是否需要用户批准
 * - execute():         实际执行函数
 *
 * 类比：类似 Command 模式中的 Command 接口。
 */
public interface Tool {
    ToolDefinition definition();
    RiskLevel riskLevel();
    boolean requiresApproval();
    ToolResult execute(Map<String, Object> params, ToolContext context);
}
