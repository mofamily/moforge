/**
 * 工具注册表（Tool Registry）
 *
 * 管理所有可被 AI Agent 调用的工具。
 * 每个工具包含：
 * 1. definition - 工具定义（名称、描述、参数 Schema），发送给 LLM
 * 2. riskLevel  - 风险级别（safe/moderate/dangerous），用于权限控制
 * 3. handler    - 实际执行函数
 *
 * 设计模式：注册表模式（Registry Pattern）
 * 类比：Java 中的 ServiceLoader / Spring Bean 容器
 * 所有工具在启动时注册，运行时按名查找执行。
 *
 * LLM Function Calling 的工作流程：
 * 1. 注册表将所有工具的 definition 发送给 LLM（作为 tools 参数）
 * 2. LLM 根据用户需求决定"调用哪个工具"
 * 3. LLM 返回 { name: "tool_name", arguments: {...} }
 * 4. 注册表根据 name 找到对应的 handler 执行
 * 5. 执行结果反馈给 LLM，LLM 决定下一步
 */

import type { Tool, ToolDefinition, ToolContext, ToolResult } from "../types";

export class ToolRegistry {
  /** 工具存储：名称 → 工具实例 */
  private tools: Map<string, Tool> = new Map();

  /**
   * 注册一个工具
   *
   * @param tool - 工具实例
   * @throws 如果工具名已存在
   */
  register(tool: Tool): void {
    const name = tool.definition.function.name;
    if (this.tools.has(name)) {
      throw new Error(`Tool "${name}" 已经注册过了`);
    }
    this.tools.set(name, tool);
  }

  /**
   * 批量注册工具
   */
  registerAll(tools: Tool[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  /**
   * 获取所有工具的 LLM 兼容定义列表
   *
   * 这些定义会作为 tools 参数发送给 LLM，
   * LLM 根据 description 和 parameters 决定是否以及如何调用工具。
   *
   * @returns OpenAI Function Calling 格式的工具定义数组
   */
  getDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values()).map((tool) => tool.definition);
  }

  /**
   * 获取指定工具
   */
  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  /**
   * 执行一个工具调用
   *
   * @param name    - 工具名
   * @param params  - 参数对象（LLM 生成的 JSON arguments）
   * @param context - 工具执行上下文（工作目录、会话 ID、批准请求等）
   * @returns 工具执行结果
   */
  async execute(
    name: string,
    params: Record<string, unknown>,
    context: ToolContext,
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        success: false,
        output: "",
        error: `未知工具: "${name}"。可用工具: ${this.listNames().join(", ")}`,
      };
    }

    // 注：需审批工具的确认已由 agent-loop 的 HITL 工具门（gateToolExecution）统一在 execute 前拦截，
    // 此处不再单独请求批准（§4.6/§4.8）。

    // #231 全端守卫：LLM 在额度耗尽 / 上下文被截断 / 输出被中断时，常吐出空参数 {} 或
    // 「arguments 是字符串」等畸形调用。此前各 handler 只做了 TS 类型断言（as string），
    // 运行时 undefined 一路传到 validateCommand → command.trim() → 抛
    // `Cannot read properties of undefined (reading 'trim')`，被包装成「工具执行失败」。
    // 这里在统一入口按工具自带 JSON Schema 的 required 做一次校验，把崩溃变成可解释的失败，
    // 让模型能据此自行修正参数重试；core 层改动同时覆盖 CLI / Web / desktop-electron。
    const rawParams = params && typeof params === "object" && !Array.isArray(params)
      ? params
      : {};
    const schema = tool.definition.function.parameters as {
      required?: unknown;
      properties?: Record<string, { type?: string }>;
    } | undefined;
    const required = Array.isArray(schema?.required) ? schema!.required as string[] : [];
    // #232 审核修正：JSON Schema 的 required 只表达「键必须存在」，**不表达「值必须非空」**。
    // 旧实现把空串也判为缺失 → write_file(content:"") / edit_file(newString:"") 这类合法业务
    // （清空文件、删掉一段代码）被误拒，模型拿到「请补全参数」后会反复重试同一件事。
    // 空串的业务语义交由各 handler 自行判断（如 bash 已单独自查 trim()===""）。
    const missing = required.filter((key) => {
      const v = (rawParams as Record<string, unknown>)[key];
      return v === undefined || v === null;
    });
    if (missing.length > 0) {
      return {
        success: false,
        output: "",
        error: `工具 "${name}" 缺少必填参数：${missing.join(", ")}。请重新调用并补全这些参数。`
          + `（本次收到：${JSON.stringify(rawParams).slice(0, 200)}）`,
      };
    }

    try {
      return await tool.handler(rawParams, context);
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        output: "",
        error: `工具 "${name}" 执行失败: ${errMsg}`,
      };
    }
  }

  /**
   * 列出所有已注册的工具名
   */
  listNames(): string[] {
    return Array.from(this.tools.keys());
  }

  /**
   * 已注册工具数量
   */
  get size(): number {
    return this.tools.size;
  }
}
