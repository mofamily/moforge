/**
 * SegTool 类型。
 *
 * 由 code-style-ts 从 `activity.ts` 提取（逻辑与类型分离）。
 */
import type { SegStatus } from "./seg-status";

export interface SegTool {
  kind: "tool";
  id: string;
  /** 原始工具名（bash / read_file …），用于右上角小标 */
  toolName: string;
  /** 人话动作（读取文件 / 运行命令 / 写入文件 …） */
  label: string;
  /** 操作目标（文件路径 / 命令 / 查询词，已截断） */
  target: string;
  status: SegStatus;
  /** 入参 JSON 文本 */
  input?: string;
  /** 成功输出 */
  output?: string;
  /** 失败原因 */
  error?: string;
  /** 本段开始时刻（epoch ms，仅运行中的工具段记录）：供「运行中 · 12s」耗时展示 */
  startedAt?: number;
}