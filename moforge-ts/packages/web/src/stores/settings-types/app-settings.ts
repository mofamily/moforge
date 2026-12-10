/**
 * AppSettings 类型。
 *
 * 由 code-style-ts 从 `settings.ts` 提取（逻辑与类型分离）。
 */
import type { EmbeddingConfig } from "./embedding-config";
import type { ProviderConfig } from "./provider-config";

export interface AppSettings {
  /** 当前选中的提供商 id */
  activeProvider: string;
  /** 思考强度档位（reasoning_effort）：仅当当前模型声明了 reasoningEfforts 才生效；切模型时由 store 校验清空 */
  reasoningEffort?: string;
  /** 全部提供商列表 */
  providers: ProviderConfig[];
  /** 界面主题：dark / light / system（跟随系统） */
  theme: "dark" | "light" | "system";
  /** UI 字体大小（像素） */
  fontSize: number;
  /** 单次任务最大对话轮数；0 = 不限制（#187） */
  maxTurns: number;
  /** #187：轮末总结单次输出预算（token），长报告需要更大时调高 */
  summaryMaxTokens: number;
  /** 单个工具调用超时（秒） */
  toolTimeout: number;
  /** #1210：调用模型轨迹里请求体预览的保存上限（字符）。默认 2MB；正常请求约 1MB，可调大。 */
  traceBodyPreviewMaxChars: number;
  /** #1209 审查：会话内模型切换策略。next=本轮结束后生效（默认）/ realtime=下一次 LLM 调用即生效 / disabled=运行中禁止切换 */
  modelSwitchPolicy: 'next' | 'realtime' | 'disabled';
  /** #163：Agent 请求授权时最多等待多久（毫秒）；0 = 永不超时 */
  interruptTimeoutMs: number;
  /** #163：授权等待超时后的处理方式：decline=按拒绝 / pause_only=仅暂停不否决 / wait=一直等 */
  interruptTimeoutAction: 'decline' | 'pause_only' | 'wait';
  /** 上下文窗口预算（token）：超出 85% 自动裁剪历史、超出 90% 压缩为摘要（§4.7 上下文编排） */
  maxContextTokens: number;
  /**
   * 执行模式（plan/direct 覆盖，默认 auto 由意图分析自动决定）：
   * - auto   ：LLM 意图分析判复杂度，复杂任务先出计划、简单任务直接执行（推荐默认）
   * - direct ：跳过计划直接执行（适合明确的小改动）
   * - plan   ：强制先出多步计划再执行（适合大型/高风险任务）
   * 权限相关（确认/监督/信任渐进）由 permissionPreset + supervision + toolPermissions 真正驱动，
   * 不再保留 execution 下的 autoConfirm* / complexityThreshold / interruptEnabled / autoSuggest /
   * maxIterations 等只读镜像字段——此前它们从不被 core 读取，属于「设置了没用」的死设置。
   */
  execution: {
    mode: "auto" | "direct" | "plan";
  };
  /**
   * §4.8.1 权限预设档位（四档杠杆，真正驱动 core 工具门禁）：
   * - autonomous 自主：读写全放行，仅硬底线（删文件/git push）确认
   * - balanced  均衡（默认）：写操作**首次确认**，勾选「记住」后本会话放行（信任渐进）
   * - cautious  谨慎：写操作**每次确认**，不接受「记住」
   * - strict    严格：所有工具（含只读）每次确认
   */
  permissionPreset: 'autonomous' | 'balanced' | 'cautious' | 'strict';
  /**
   * §4.8 监督粒度（与档位正交，只会更严不会更松）：
   * off=不额外加强 / step=计划模式每步确认（默认）/ risky-only=风险步骤与工具强制确认 / full=每个工具都确认
   */
  supervision: 'off' | 'step' | 'risky-only' | 'full';
  /**
   * §4.8 各命令细项权限覆盖（"各命令细项开关"）：按工具名覆盖档位裁决。
   * - allow：该工具直接放行（仍受硬底线约束，删除 / git push 等永远确认）
   * - deny ：该工具每次确认、不可「记住」
   * - ask  ：该工具每次确认、可「记住」（信任渐进）
   * 未列出的工具走 permissionPreset 档位。键为工具名（如 file_write / bash / git_push）。
   */
  toolPermissions: Record<string, 'allow' | 'deny' | 'ask'>;
  /**
   * 语义检索（RAG Embedding）独立配置，与对话模型解耦（#72）。
   * 缺省关闭；开启后后端用本配置构造向量化器，任意 OpenAI 兼容 embeddings 端点均可。
   */
  embedding?: EmbeddingConfig;

  /**
   * #161 anysearch AI 搜索工具配置：仅需 API Key，密钥本地落盘（权限 0600）、GET 脱敏、PUT 掩码保护。
   * 缺省不存在；配置后 Agent 即可调用 anysearch 工具做可溯源实时检索。
   */
  anysearch?: { apiKey?: string; keyConfigured?: boolean };
  /** #197：接口取不到窗口时的全局统一兜底档位（token），设置项，默认 128k。 */
  contextWindowFallback?: number;
  /** #210：历史数据前端加载上限。长会话/长轨迹一次性全量渲染会卡死前端，
   *  改为只渲染最近 N 条，超出部分由「加载更多」按需取；这三个数字也是各区域总量统计口径。 */
  historyMessageLimit?: number;
  historyTraceLimit?: number;
  historySessionLimit?: number;
  /** #220：系统通知总开关。关→既不记录历史也不弹 OS 弹窗；开→记录全部终态（历史完整）。 */
  notificationsEnabled?: boolean;
  /** #220：成功级是否弹 OS 弹窗（不影响记录）。默认 true。 */
  notifyOnSuccess?: boolean;
  /** #220：失败/取消级是否弹 OS 弹窗（不影响记录）。默认 true。 */
  notifyOnFailure?: boolean;
  /** #220：仅当窗口/页面不在前台才弹 OS 弹窗（前台不打扰）。默认 true。 */
  notifyOnlyWhenBackground?: boolean;
}