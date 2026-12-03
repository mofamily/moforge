/**
 * InterruptView 类型。
 *
 * 由 code-style-ts 从 `task.ts` 提取（逻辑与类型分离）。
 */

export interface InterruptView {
  /** 中断 id（回传锚点） */
  interruptId: string;
  /** 锚定的步骤 id（V3 树节点渲染） */
  stepId?: string;
  /** 计划 id */
  planId?: string;
  /** 中断种类（confirm 授权 / choice 选项 / input 自由录入） */
  kind: "confirm" | "choice" | "input" | "batch";
  /** 标题/提问 */
  title: string;
  /** 补充说明 */
  message?: string;
  /** 选项列表（choice 事件） */
  options?: { id: string; label: string }[];
  /** 选项不足时允许自由录入（场景 C） */
  allowCustom?: boolean;
  /** 密码/密钥输入（前端掩码，不回显明文） */
  mask?: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** 高危影响说明（confirm 事件，§4.8） */
  impact?: string;
  /** #61：待执行工具名（confirm 事件） */
  toolName?: string;
  /** #61：待执行工具入参（已脱敏，供授权卡结构化展示具体命令/参数） */
  params?: Record<string, unknown>;
  /** #61：从入参提炼的关键命令/路径摘要（bash 的 command、write_file 的 path 等） */
  commandPreview?: string;
  /** #61 步骤级授权：无具体工具命令时下发的步骤描述/预期产出/危险等级 */
  stepPreview?: {
    index?: number;
    description: string;
    expectedOutcome?: string;
    safety?: "safe" | "risky" | "dangerous";
  };
  /** 风险等级（confirm 事件） */
  riskLevel?: "safe" | "risky" | "dangerous";
  /**
   * 是否允许勾选「记住此授权」（§4.8.2 信任渐进），由 core 按当前权限档位裁决下发。
   * 缺省（旧后端未下发）时按 riskLevel 兜底：非 dangerous 即允许，保持向后兼容。
   */
  allowRemember?: boolean;
  /** 批量问卷（F1）：多题向导，仅 kind="batch" 时存在 */
  questions?: Array<{ qid: string; kind: "choice" | "input"; question: string; multiple?: boolean; options?: { id: string; label: string }[]; allowCustom?: boolean; supplement?: boolean; placeholder?: string }>;
  /** 批量题数 */
  total?: number;
}