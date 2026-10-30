/**
 * AppConfig 类型。
 *
 * 由 code-style-ts 从 `config.ts` 提取（逻辑与类型分离）。
 */
import type { ProviderConfig } from "./provider-config";

export interface AppConfig {
  /** 所有可选的模型提供商列表 */
  providers: ProviderConfig[];
  /** 当前选中的提供商 id（对应 `providers` 中的一项） */
  activeProvider: string;
  /** 单次任务允许的最大对话轮数，防止 Agent 无限循环 */
  maxTurns: number;
  /** 单个工具调用的超时时间（毫秒） */
  toolTimeout: number;
  /** #163：Agent 请求授权时最多等待多久（毫秒）；0 = 永不超时 */
  interruptTimeoutMs: number;
  /** #163：授权等待超时后的处理方式：decline=按拒绝 / pause_only=仅暂停 / wait=一直等 */
  interruptTimeoutAction: "decline" | "pause_only" | "wait";
  /** UI 字体大小（像素） */
  fontSize: number;
  /** 界面主题 */
  theme: "dark" | "light";
}