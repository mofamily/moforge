/**
 * DirectoryProfileRole 类型。
 *
 * 由 code-style-ts 从 `directory-profile.ts` 提取（逻辑与类型分离）。
 */

export interface DirectoryProfileRole {
  /** 用户在目录里偏好的技术栈/语言，如 ['Java', 'Vue'] */
  techStack?: string[];
  /** 用户在目录里的操作习惯标签，如 ['简洁回答', '不自动 git 提交'] */
  preferences?: string[];
  /** 最近一次画像更新时间（ISO 8601） */
  updatedAt?: string;
  /** 画像条目数（用于聚合时判断新鲜度） */
  entryCount?: number;
}
