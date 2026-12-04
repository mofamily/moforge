/**
 * CallToolResult 类型。
 *
 * 由 code-style-ts 从 `mcp-types.ts` 自动拆分为每 interface 一文件；字段注释见内联。
 */

export interface CallToolResult {
  /** 工具返回的内容块（文本/图片/资源） */
  content: Array<{
    type: "text" | "image" | "resource";
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  /** 是否为错误结果（工具执行失败但协议层成功） */
  isError?: boolean;
}

// ---- MCP Server 配置 ----

