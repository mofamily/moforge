/**
 * DirectoryProfile 类型。
 *
 * 由 code-style-ts 从 `directory-profile.ts` 提取（逻辑与类型分离）。
 */
import type { DirectoryProfileRole } from "./directory-profile-role";

export interface DirectoryProfile {
  /** 目录工作根（agent 身份锚点） */
  projectPath: string;
  /** 跨任务沉淀的用户理解条目（自由文本 + 来源/时间，便于聚合去重） */
  entries: Array<{
    kind: "preference" | "habit" | "tech_stack" | "behavior";
    text: string;
    source?: string;
    timestamp?: number;
  }>;
  /** 角色聚合信息（可选） */
  role?: DirectoryProfileRole;
}
