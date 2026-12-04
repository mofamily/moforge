/**
 * 聊天消息视图类型（从 stores/chat.ts 拆出，供组件/时间线跨文件引用）
 */
import type { ChatAttachment, ChatMessage } from "./chat-types";
export type { ChatAttachment, ChatMessage } from "./chat-types";

/** 多模态附件（图片/视频/音频）的引用元数据，随消息持久化并在历史回放时渲染缩略图。 */


