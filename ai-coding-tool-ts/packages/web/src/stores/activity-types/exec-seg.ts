/**
 * ExecSeg 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */
import type { SegAsk } from "./seg-ask";
import type { SegFile } from "./seg-file";
import type { SegMeta } from "./seg-meta";
import type { SegText } from "./seg-text";
import type { SegThinking } from "./seg-thinking";
import type { SegTool } from "./seg-tool";

export type ExecSeg = SegText | SegThinking | SegMeta | SegTool | SegFile | SegAsk;