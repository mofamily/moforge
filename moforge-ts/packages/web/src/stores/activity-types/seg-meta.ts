/**
 * SegMeta 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */
import type { SegStatus } from "./seg-status";

export interface SegMeta {
  kind: "meta";
  /** 稳定 id（同一语义复用时覆盖，如 context / planning / step:<id>） */
  id: string;
  tag: "context" | "plan" | "step" | "llm" | "cost" | "inject";
  label: string;
  target?: string;
  status?: SegStatus;
  /** #286：可展开详情（召回话题 / 模型输出预览）；旧数据无此字段时仅显示摘要 */
  detail?: string;
  /** #1209-3：请求体/输出等大块内容按类型分栏展示，避免一股脑塞进纯文本 detail */
  detailParts?: Array<{ title: string; kind: "json" | "text"; content: string }>;
  /** #1209-4：服务端事件序号；存在时前端按此恢复因果顺序 */
  seq?: number;
}