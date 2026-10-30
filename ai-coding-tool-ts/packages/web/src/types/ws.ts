/**
 * 后端经 WebSocket 下发的事件消息统一结构（类型转发壳）。
 *
 * 实体类型已全部抽取至 ./ws-types/（每类型一文件），本文件仅作路径兼容转发：
 * 旧导入路径 `../types/ws` 与 `../types`（barrel）不受影响。
 *
 * #115 自审修复：2026-10-04 类型抽取时残留孤儿注释与悬空联合成员（`| { type: "image_url" … }`），
 * 构成语法错误；因已无模块直接 import 本文件（仅 types/index.ts barrel 转发）而不影响运行，
 * 全量 tsc --noEmit 才暴露。恢复为合法转发壳。
 */
export type {
  TrustGrant,
  WSMessage,
  ActiveToolCall,
  ChatInputImage,
  VisionContent,
  PendingConfirmation,
  AskResolvedItem,
} from "./ws-types";
