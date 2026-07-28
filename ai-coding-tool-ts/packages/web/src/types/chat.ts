/**
 * 聊天消息视图类型（从 stores/chat.ts 拆出，供组件/时间线跨文件引用）
 */

export interface ChatMessage {
  /** 消息唯一标识 */
  id: string;
  /** 消息来源角色 */
  role: "user" | "assistant" | "system" | "tool";
  /** 文本内容（流式输出时会被增量追加） */
  content: string;
  /** 附带图片（多模态输入用），每项为一个 dataUrl */
  images?: { dataUrl: string }[];
  /** 助手发起的工具调用列表 */
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  /** 工具调用结果列表，便于在消息气泡内联展示执行结果 */
  toolResults?: {
    /** 关联的工具调用 id */
    toolCallId?: string;
    /** 工具名称 */
    name: string;
    /** 执行结果：是否成功及输出/错误 */
    result: { success: boolean; output?: string; error?: string };
    /** 所属任务步骤 id（可选） */
    stepId?: string;
    /** 所属任务步骤标题（可选） */
    stepTitle?: string;
    /** 所属任务步骤序号（可选） */
    stepIndex?: number;
  }[];
  /** 真实 LLM 推理流（reasoning_content 逐段累积），用于对话气泡内「思考过程」展示（§H2） */
  thinking?: string[];
  /** 创建时间戳（毫秒） */
  timestamp: number;
  /** 是否处于流式输出中（用于显示打字动画） */
  streaming?: boolean;
}
