/**
 * Main agent。
 *
 * 导出符号：MainAgent, mainAgent。
 */
import type { RagService } from "../rag/rag-service";
import type { UserProfileEntry, UserProfileResult } from "../rag/rag-types";
import { getSessionManager } from "../session/session-manager";

/**
 * MainAgent — 用户级主脑（问题9/§4.9 多Agent 架构）。
 *
 * 单例，不直接处理用户消息，只服务 WorkspaceAgent：
 * - 维护 user_profile（用户习惯/偏好/历史反馈，跨会话共享）
 * - 提供用户画像检索与记录 API（供 WorkspaceAgent 在规划/执行时调用）
 * - Skill 注册表（后续扩展，当前留空）
 *
 * 数据隔离：user_profile 按 userId（暂为单用户），project_memory 按 workspacePath。
 * 与 WorkspaceAgent 通信：直接方法调用（同进程），不引 RPC。
 */
export class MainAgent {
  private ragService: RagService | null = null;
  private userId: string = "default";

  /** 注入 RagService（RAG 初始化后调用） */
  setRagService(ragService: RagService | null): void {
    this.ragService = ragService;
  }

  /**
   * 从 user_profile 检索与查询相关的用户习惯/偏好/历史反馈。
   * @param question 查询文本（通常是当前用户消息/任务目标）
   * @param topK 返回条数
   * @returns 相关画像条目（按相似度降序），失败时返回空数组
   */
  async queryUserProfile(question: string, topK: number = 3): Promise<UserProfileResult[]> {
    // ① 向量语义检索（增强）：embedding 可用时首选
    let vector: UserProfileResult[] = [];
    if (this.ragService) {
      try {
        vector = await this.ragService.searchUserProfile(question, topK);
      } catch {
        vector = [];
      }
    }
    if (vector.length > 0) return vector.slice(0, topK);
    // ② 结构化兜底（记忆真相源，不依赖 embedding）：向量无结果或不可用时仍要召回记忆
    try {
      const mgr = getSessionManager();
      if (mgr && typeof mgr.searchUserProfileEntries === "function") {
        const fallback = mgr.searchUserProfileEntries(question, topK);
        if (fallback.length > 0) {
          return fallback.map((e) => ({ summary: e.text, score: e.score, kind: e.kind }));
        }
      }
    } catch {
      /* best-effort */
    }
    return [];
  }

  /**
   * 记录用户行为到 user_profile（best-effort，不阻塞主流程）。
   * @param kind 画像来源（planner_thinking / interrupt_feedback / preference）
   * @param text 画像文本
   * @param sessionId 来源会话 ID（可空）
   */
  async recordUserBehavior(
    kind: UserProfileEntry["kind"],
    text: string,
    sessionId?: string,
  ): Promise<void> {
    if (!text) return;
    const clean = text.trim();
    if (!clean) return;
    const entry = { kind, text: clean, sessionId };
    // ① 结构化落库（记忆真相源，不依赖 embedding）：始终尝试，失败必须显式暴露
    try {
      getSessionManager().saveUserProfileEntry(entry);
    } catch (err) {
      console.error("[MainAgent] saveUserProfileEntry (structured) failed:", err);
    }
    // ② 向量索引（语义检索增强，best-effort）：embedding 不可用时不再让记忆整体为空
    if (this.ragService) {
      try {
        await this.ragService.indexUserProfile([
          { kind, text: clean, sessionId, timestamp: Date.now() },
        ]);
      } catch (err: any) {
        console.warn("[MainAgent] indexUserProfile (vector) failed, structured copy retained:", err?.message || err);
      }
    }
  }

  /**
   * 列出全部用户画像条目（记忆面板展示用）。
   */
  async listUserProfile(): Promise<UserProfileEntry[]> {
    if (!this.ragService) return [];
    try {
      return await this.ragService.listUserProfile();
    } catch {
      return [];
    }
  }

  /**
   * 导出用户画像 JSON（跨设备迁移）。
   */
  async exportUserProfile(): Promise<string> {
    if (!this.ragService) return "[]";
    return await this.ragService.exportUserProfile();
  }

  /**
   * 导入用户画像 JSON（跨设备迁移）。
   */
  async importUserProfile(jsonStr: string): Promise<void> {
    if (!this.ragService) return;
    await this.ragService.importUserProfile(jsonStr);
  }

  /**
   * 清空全部用户画像（记忆重置）。
   */
  async clearUserProfile(): Promise<void> {
    if (!this.ragService) return;
    await this.ragService.clearUserProfile();
  }

  /** Skill 注册表（后续扩展） */
  listSkills(): { name: string; description: string }[] {
    // TODO: 后续从 ~/.moforge/skills/ 扫描已安装 skill
    return [];
  }

  getSkill(_name: string): { name: string; description: string } | null {
    // TODO: 后续实现
    return null;
  }
}

/** 全局 MainAgent 单例（问题9/§4.9.3：一个全局 MainAgent） */
export const mainAgent = new MainAgent();
