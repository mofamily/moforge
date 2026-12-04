/**
 * Tool context。
 *
 * 导出符号：ToolContext。
 */
import type { LLMProvider } from "../llm";

/**
 * 工具执行上下文：handler 调用时拿到的运行环境信息。
 *
 * 含工作区根目录、会话 ID、可选 LLM Provider、取消信号等。
 */
export interface ToolContext {
  /** 工具执行的工作区根目录，用于安全路径校验 */
  workspacePath: string;
  /** 当前会话 ID */
  sessionId: string;
  /**
   * 当前会话的 LLM Provider（§4.6.2，供 image_describe 等多模态工具调用）。
   * 可选：历史回放/测试场景构造 context 时可能不传。
   */
  provider?: LLMProvider;
  /** 当前会话使用的模型名（供工具按需传入 provider.chat） */
  model?: string;
  /**
   * 当前请求的上下文预算快照（仅预算敏感工具消费，如 search_history）。
   * currentTokens 是工具结果回填前对当前消息序列的估算；工具据此控制返回体积，
   * 避免单次工具返回挤占后续 LLM 请求窗口。缺失时工具回退到自身保守字符预算。
   */
  contextBudget?: {
    maxTokens: number;
    currentTokens: number;
  };
  /**
   * 文件工具写/改/删后回调（§6.3/§6.10）：携带旧/新内容，由 AgentLoop 转为 file_changed 事件。
   * 可选——历史回放/测试场景构造 context 时可能不传。
   */
  onFileChanged?: (
    path: string,
    operation: "create" | "modify" | "delete",
    oldContent: string,
    newContent: string,
  ) => void;
  /**
   * §18.6.1 H1: 取消信号。agent-loop 为每个工具调用建立独立 AbortController，
   * 超时或用户取消时 abort；长时运行的工具（如 bash 子进程）应监听并 kill 底层进程，避免悬挂。
   */
  signal?: AbortSignal;
}
