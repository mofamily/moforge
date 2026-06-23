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

import type { Tool, ToolDefinition, ToolContext, ToolResult } from '../index';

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
        output: '',
        error: `未知工具: "${name}"。可用工具: ${this.listNames().join(', ')}`,
      };
    }

    // 需要用户确认的操作，先请求批准
    if (tool.requiresApproval && context.requestApproval) {
      const approved = await context.requestApproval(
        `即将执行 ${name}，参数: ${JSON.stringify(params, null, 2)}`,
      );
      if (!approved) {
        return {
          success: false,
          output: '',
          error: '用户取消了此操作',
        };
      }
    }

    try {
      return await tool.handler(params, context);
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        output: '',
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
