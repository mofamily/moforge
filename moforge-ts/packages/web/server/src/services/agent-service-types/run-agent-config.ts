/**
 * RunAgentConfig 类型。
 *
 * 由 code-style-ts 从 `agent-service.ts` 提取（逻辑与类型分离）。
 */
import type { AttachmentMeta } from "./attachment-meta";

export interface RunAgentConfig {
  providerId: string;
  apiKey: string;
  model: string;
  baseURL: string;
  maxTurns: number;
  toolTimeout: number;
  maxContextTokens?: number;
  /** #187：轮末总结单次输出预算（token），默认 8192 */
  summaryMaxTokens?: number;
  /** #1210：请求体轨迹预览上限（字符），默认 2MB */
  traceBodyPreviewMaxChars?: number;
  /** #163：授权等待上限（毫秒），0 = 永不超时；缺省由 core 用 10 分钟 */
  interruptTimeoutMs?: number;
  /** #163：超时处理方式 decline | pause_only | wait */
  interruptTimeoutAction?: "decline" | "pause_only" | "wait";
  projectPath?: string;
  execution?: {
    mode?: "auto" | "direct" | "plan";
  };
  /** §4.8.1 权限档位：autonomous / balanced / cautious / strict（默认 balanced） */
  permissionPreset?: string;
  /** §4.8 监督粒度：off / step / risky-only / full（默认 step） */
  supervision?: string;
  /** §4.8 各命令细项覆盖：命令名 → allow/deny/ask（覆盖档位裁决，硬底线不受影响） */
  toolPermissions?: Record<string, "allow" | "deny" | "ask">;
  /** 前端发送时生成的 assistant 消息 id（权威主键）：服务端落库复用，刷新回放时执行流 key 与消息 id 对齐 */
  assistantId?: string;
  /** §3.1 队列优先级：数值越大越先出队（默认 0）；仅在队列策略为 priority 时参与排序 */
  queuePriority?: number;
  /** 本次用户消息携带的多模态附件元数据（前端上传后回传），落库时回链到用户消息 */
  attachments?: AttachmentMeta[];
}