package com.moforge.core.tools;

import com.moforge.core.model.RiskLevel;
import com.moforge.core.model.ToolContext;
import com.moforge.core.model.ToolDefinition;
import com.moforge.core.model.ToolResult;

import java.util.Map;

/**
 * 工具接口 -- 每个可被 LLM 调用的工具都实现此接口。
 * <p>
 * - definition():      返回工具定义（名称、描述、参数 Schema），发送给 LLM
 * - riskLevel():       风险级别，用于权限控制
 * - requiresApproval(): 是否需要用户批准
 * - execute():         实际执行函数
 * <p>
 * 类比：类似 Command 模式中的 Command 接口。
 *
 * @author jizhen
 * @CreateDate: 2026/9/17 03:55
 * @Version: 1.0
 */
public interface Tool {
    /**
     * 返回工具定义（名称、描述、参数 JSON Schema），该定义会被发送给 LLM 作为可调用工具声明。
     *
     * @return 工具定义对象
     */
    ToolDefinition definition();

    /**
     * 返回该工具的风险级别（SAFE / MODERATE / DANGEROUS），用于权限与确认策略的判定。
     *
     * @return 风险级别
     */
    RiskLevel riskLevel();

    /**
     * 返回执行该工具前是否需要用户显式批准；返回 true 时由 {@link ToolRegistry} 触发确认回调。
     *
     * @return true 表示需要批准，false 表示可直接执行
     */
    boolean requiresApproval();

    /**
     * 执行工具的具体逻辑。
     *
     * @param params  由 LLM 生成的参数（已解析为 Map）
     * @param context 当前执行上下文（含工作目录等信息）
     * @return 执行结果（成功/失败标志、输出文本与错误信息）
     */
    ToolResult execute(Map<String, Object> params, ToolContext context);
}
