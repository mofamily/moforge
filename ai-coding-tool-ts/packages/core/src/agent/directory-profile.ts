/**
 * 目录级用户画像（B 预留，§3.2 / §3.3 / §3.4 v2.1 冻结版）
 *
 * ⚠️ 本模块**本轮只定义约定与契约（类型 + 纯函数 + 注释），不产生任何运行时行为变更**。
 * 真实画像读写与「目录 agent → 总 agent」同步为后续迭代落地，架构在此刻已不锁死单 agent。
 *
 * ----------------------------------------------------------------------------
 * §3.2 目录级用户画像（目录 agent 维护）
 * ----------------------------------------------------------------------------
 * 每个目录 agent 维护「目录画像」：该目录下的用户偏好、习惯、行为方式、常用技术栈等。
 * 存储约定：`<projectPath>/.agent/profile.json`（亦可演进为 DB 按 projectPath 分区，
 * 区别于现有 `MainAgent` 用户级单例——后者演进为**总 agent 聚合器**，见 §3.3）。
 *
 * §3.3 总 agent = 用户画像聚合器（不是任务调度器）
 *   数据流（用户设计）：
 *     任务执行 → 目录 agent 学习 → 更新目录画像(.agent/profile.json)
 *              → 同步增量给总 agent → 总 agent 合并 → 全局用户理解越来越清晰
 *   总 agent 不调度任务执行，它是画像聚合/同步中心。
 *   复用现有 `MainAgent` 单例演进为总 agent 聚合器（§决策记录 7），避免重复概念。
 *
 * §3.4 子任务 / 画像同步协议（契约，当前 `subtask_start/end` 仅透传，语义锁定如下）：
 *   - `subtask_start`：目录 agent 向总 agent 提交一次画像增量同步（或未来任务派发）
 *   - `subtask_end`：该同步/子任务完成
 *   - `subtaskId`：同步批次 / 子任务唯一 id
 *   - `parentStepId`：所属目录 agent / 父步骤 id
 *   - `depth`：层级（0=目录 agent→总 agent，1=更深层）
 *   - `name`：agent 角色（如 coder / reviewer / profile-sync）
 *   备选：新增 `profile_sync` 事件类型（更语义化），落地时二选一；契约「目录增量 → 总 agent」现在锁定。
 */

import { join } from "path";
import { normalizeProjectPath } from "../session/session-manager";

/** 目录画像的角色统计（可选，用于聚合时去重/权重）。 */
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

/**
 * 目录级用户画像结构（§3.2）。
 * 当前作为约定类型存在；后续目录 agent 在每次任务结束后把增量写入此结构并落盘 `.agent/profile.json`。
 */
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

/**
 * 解析目录画像文件路径：`<projectPath>/.agent/profile.json`。
 * 纯路径计算，无副作用（不创建目录/不读盘）。
 */
export function resolveDirectoryProfilePath(projectPath: string): string {
  const root = normalizeProjectPath(projectPath) || projectPath;
  return join(root, ".agent", "profile.json");
}

/**
 * 构造一个空的目录画像（供目录 agent 首次落地时初始化 `.agent/profile.json`）。
 */
export function emptyDirectoryProfile(projectPath: string): DirectoryProfile {
  return {
    projectPath: normalizeProjectPath(projectPath) || projectPath,
    entries: [],
    role: { techStack: [], preferences: [], entryCount: 0 },
  };
}

/**
 * ▶ 预留同步契约（§3.3 / §3.4，本轮不实现，仅定义签名与语义，供后续接入）。
 *
 * 目录 agent 在一次任务结束后调用本函数把本地目录画像增量同步给总 agent（MainAgent 聚合器）。
 * 当前为 NOOP 占位：
 *   - 真实实现应在 `guardedRun` 任务结束处调用 `syncDirectoryProfileToMainAgent(projectPath)`；
 *   - 内部读取 `resolveDirectoryProfilePath(projectPath)` 的本地画像 + 调用 `mainAgent.recordUserBehavior(...)`；
 *   - 同步时机（§决策记录 6）：每次任务结束触发增量同步（亦可扩展为实时）。
 */
export function syncDirectoryProfileToMainAgent(_projectPath: string): void {
  // 预留：后续实现见 §3.3 数据流。当前不写盘、不调用 MainAgent，纯契约占位。
}
