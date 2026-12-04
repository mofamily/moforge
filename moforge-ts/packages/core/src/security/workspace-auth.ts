/**
 * 工作区授权助手（安全边界核心）
 *
 * 设计意图（见主代理安全设计）：文件 / 代码生成 / 搜索等工具默认只能访问「选中的工作目录」。
 * 若要访问工作目录之外的目录，需经用户授权（HITL/interrupt 批准）；一旦批准，将该目录记入
 * 会话级 allowlist，后续同目录访问直接放行。
 *
 * 为兼顾「不破坏既有 HITL 流」的硬约束，本模块提供两种放行通道，二者并存：
 *   1) env：MOFORGE_ALLOWED_DIRS（旧 AI_TOOL_ALLOWED_DIRS 兼容；冒号分隔的绝对目录，Windows 亦可）静态放行的额外目录；
 *   2) 运行时：approve(dir) 在用户经 HITL 批准后将目录加入会话 allowlist。
 *
 * 越权访问一律 throw，并把「请求的绝对路径」写入错误信息，便于上层向用户展示并走授权流程。
 * 注：与既有 gateToolExecution/interrupt 流的深度集成风险较高，本实现采用「严格绑定工作区
 * + env/approve 放行」的最小正确方案（详见任务说明），拒绝时抛错由工具层原样回传 LLM。
 */
import * as path from "path";
import { brandEnv } from "../config/env";

/** 会话级 allowlist：approve() 写入，按 sessionId 隔离（per-session 记忆，避免跨会话越权共享）。 */
const SESSION_ALLOWED_DIRS = new Map<string, Set<string>>();

/** #171：会话级拒绝表——用户明确拒过的路径不再重复弹卡（与 #163 级联刷屏同类问题的解法）。 */
const SESSION_DENIED_PATHS = new Map<string, Set<string>>();

/** 从 MOFORGE_ALLOWED_DIRS（旧 AI_TOOL_ALLOWED_DIRS 兼容）环境变量读取静态放行目录（冒号分隔的绝对路径）。 */
function readEnvAllowedDirs(): string[] {
  const raw = brandEnv("ALLOWED_DIRS");
  if (!raw) return [];
  return raw
    .split(":")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => path.resolve(s));
}

export class WorkspaceAuthorizer {
  private readonly root: string;
  private readonly sessionId: string;

/**
 * 构造工作区授权器。
 * @param workspaceRoot 选中的工作目录根（规范化为绝对路径，作为授权边界基准）
 * @param sessionId 会话 ID，用于隔离运行时授权目录（避免跨会话越权共享）
 */
  constructor(workspaceRoot: string, sessionId: string) {
    this.root = path.resolve(workspaceRoot);
    this.sessionId = sessionId;
  }

  /** 判断绝对路径是否落在工作根目录或任一授权目录内（含 env 与运行时 approve 目录）。 */
  isAuthorized(absPath: string): boolean {
    const p = path.resolve(absPath);
    if (this.inside(p, this.root)) return true;
    for (const d of readEnvAllowedDirs()) {
      if (this.inside(p, d)) return true;
    }
    const allowed = SESSION_ALLOWED_DIRS.get(this.sessionId);
    if (allowed) {
      for (const d of allowed) {
        if (this.inside(p, d)) return true;
      }
    }
    return false;
  }

  /** 运行时授权：将用户批准的目录加入会话 allowlist（同进程后续访问直接放行）。 */
  approve(dir: string): void {
    const set = SESSION_ALLOWED_DIRS.get(this.sessionId) ?? new Set<string>();
    set.add(path.resolve(dir));
    SESSION_ALLOWED_DIRS.set(this.sessionId, set);
    // 批准后同路径的旧拒绝记录失效（避免「先拒后批」仍被拒绝表拦住）
    this.undeny(dir);
  }

  /** #171：记录用户对本路径（及其子路径）的拒绝。 */
  deny(target: string): void {
    const set = SESSION_DENIED_PATHS.get(this.sessionId) ?? new Set<string>();
    set.add(path.resolve(target));
    SESSION_DENIED_PATHS.set(this.sessionId, set);
  }

  /** #171：路径是否落在本会话已拒绝的条目内（拒绝目录即覆盖其子树，与 approve 同口径）。 */
  isDenied(target: string): boolean {
    const denied = SESSION_DENIED_PATHS.get(this.sessionId);
    if (!denied) return false;
    const p = path.resolve(target);
    for (const d of denied) {
      if (this.inside(p, d)) return true;
    }
    return false;
  }

  /** #171：撤销某路径的拒绝记录（批准后旧拒绝不应继续拦住它）。 */
  undeny(target: string): void {
    const denied = SESSION_DENIED_PATHS.get(this.sessionId);
    if (!denied) return;
    denied.delete(path.resolve(target));
  }

  /**
   * 断言路径在授权边界内。
   * @returns {ok:true} 或 {ok:false, requestedDir}（requestedDir 为规范化后的绝对路径，便于上层展示/授权）
   */
  assertWithin(absPath: string): { ok: true } | { ok: false; requestedDir: string } {
    if (this.isAuthorized(absPath)) return { ok: true };
    return { ok: false, requestedDir: path.resolve(absPath) };
  }

  /** p 是否等于 base，或位于 base 子树下（base + 路径分隔符前缀）。 */
  private inside(p: string, base: string): boolean {
    return p === base || p.startsWith(base + path.sep);
  }
}
