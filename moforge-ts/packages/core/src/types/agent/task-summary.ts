/**
 * 结构化任务总结（G4，§4.1.3）：由 Web task_done 分支组装，向后兼容旧端（string）。
 */
export interface TaskSummary {
  overview: string;
  stats: { total: number; done: number; failed: number; skipped: number };
  sections: { severity: "critical" | "major" | "minor" | "ok"; title: string; detail: string }[];
  /**
   * #31：需要用户拍板/下一步的决策项（「结果报告」第三段）。
   * 由轮末 LLM 总结产出；无待决策事项时省略或为空数组。
   */
  decisions?: string[];
  /** #31：本轮终态（done=正常完成 / cancelled=用户取消 / error=异常中断），用于前端标注与总结措辞 */
  outcome?: "done" | "cancelled" | "error";
  /**
   * #186：标记「这不是模型归纳，而是本地兜底」。
   *
   * LLM 总结失败（超时/空返回/解析异常）时，此前的兜底卡会输出一句机械汇总，
   * 外观与真归纳完全一样，用户无从分辨。置 true 后前端明确标注「未归纳」，不伪装。
   */
  unsummarized?: boolean;
}
