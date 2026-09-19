import type { PermissionPreset, Supervision } from "../types";

/**
 * 权限裁决策略（§4.8 三段式权限模型的**唯一**判定入口）。
 *
 * 为什么单独成文件：此前"四档预设"只映射到前端 `execution.autoConfirmSafe`，
 * core 的 `gateToolExecution` 根本不读它 → 预设是装饰；而写工具被标 safe/moderate
 * 又永不进工具门 → 信任渐进无种子。把裁决收口到这里后，
 * agent-loop（工具级）与 AutoConfirmGate（步骤级）读同一张表，行为不会再各说各话。
 *
 * 三段式语义：
 *  1. **硬底线**（dangerous）：删文件 / git push 等，永远确认、永不缓存、任何档位不可降级；
 *  2. **信任渐进**（risky）：写文件 / 执行命令等，balanced 档首次确认，勾选「记住」后本会话放行；
 *  3. **直接放行**（safe）：读文件 / 搜索等查询操作，除 strict 档外不打扰。
 */

/** 归一化后的工具风险级别（tool.riskLevel 的 'moderate' 已归一为 'risky'） */
export type ToolRiskClass = "safe" | "risky" | "dangerous";

/** 默认权限档位：均衡（写操作首次确认 + 信任渐进） */
export const DEFAULT_PERMISSION_PRESET: PermissionPreset = "balanced";

/** 默认监督粒度：计划模式每步确认（工具级交给预设裁决） */
export const DEFAULT_SUPERVISION: Supervision = "step";

/** 单次工具门禁裁决结果 */
export interface ToolGateDecision {
  /** 是否需要向用户发起确认中断 */
  needsConfirm: boolean;
  /**
   * 是否允许参与信任缓存（命中则跳过中断；授权且勾选「记住」则写入）。
   * 硬底线与"显式加强监督"场景恒为 false，避免一次授权永久放行。
   */
  trustEligible: boolean;
  /** 判定来源，便于日志排查与中断卡文案 */
  reason: "hard-line" | "supervision" | "tool-approval" | "preset" | "auto-pass" | "tool-override";
}

/** 该档位是否接受「记住此授权」（仅"首次确认后放行"语义的档位为 true） */
function presetAllowsTrust(preset: PermissionPreset): boolean {
  return preset === "balanced" || preset === "autonomous";
}

/**
 * 裁决某次工具调用是否需要人工确认。
 *
 * 判定顺序（短路，先严后宽）：
 *  ① 硬底线：`dangerous` → 必确认、不可缓存；
 *  ② 监督强制：`supervision='full'`（逐操作）或 `'risky-only'` 命中 risky → 必确认、不吃缓存
 *     （用户显式把监督拧紧时，不该被历史"记住"绕过）；
 *  ③ 工具自声明 `requiresApproval` → 必确认，但非危险级允许信任渐进；
 *  ④ 四档预设杠杆：
 *     - autonomous：safe/risky 全放行；
 *     - balanced ：risky 确认（可记住）、safe 放行；
 *     - cautious ：risky 每次确认（不可记住）、safe 放行；
 *     - strict   ：所有工具每次确认（不可记住）。
 *
 * @param params.preset 用户选择的权限档位
 * @param params.supervision 监督粒度（正交叠加，只会更严不会更松）
 * @param params.riskClass 归一化风险级别
 * @param params.requiresApproval 工具自身声明的 requiresApproval
 * @returns 是否确认 + 是否可走信任缓存 + 判定来源
 */
/** 单工具细项覆盖（"各命令细项开关"）：allow=放行 / deny=每次确认不可记 / ask=每次确认可记 */
export type ToolOverride = "allow" | "deny" | "ask";

export function resolveToolGate(params: {
  preset: PermissionPreset;
  supervision: Supervision;
  riskClass: ToolRiskClass;
  requiresApproval: boolean;
  /** 该工具在设置页被用户显式指定的细项覆盖；undefined 表示走档位裁决 */
  override?: ToolOverride;
}): ToolGateDecision {
  const { preset, supervision, riskClass, requiresApproval, override } = params;

  // ① 硬底线：任何档位都不可降级，且永不被信任缓存放行（即使 allow 覆盖也不绕过）
  if (riskClass === "dangerous") {
    return { needsConfirm: true, trustEligible: false, reason: "hard-line" };
  }

  // ①.⑤ 单工具细项覆盖（最具体，优先于档位；但仍受硬底线约束）：
  // - allow：用户显式信任该工具 → 直接放行
  // - deny：用户显式封锁该工具 → 每次确认、不可记住
  // - ask ：用户要求每次确认但允许「记住」→ 信任渐进
  if (override === "allow") {
    return { needsConfirm: false, trustEligible: false, reason: "tool-override" };
  }
  if (override === "deny") {
    return { needsConfirm: true, trustEligible: false, reason: "tool-override" };
  }
  if (override === "ask") {
    return { needsConfirm: true, trustEligible: true, reason: "tool-override" };
  }

  // ② 监督强制（显式拧紧 → 每次都问，不吃缓存）
  const supervisionForce =
    supervision === "full" || (supervision === "risky-only" && riskClass === "risky");
  if (supervisionForce) {
    return { needsConfirm: true, trustEligible: false, reason: "supervision" };
  }

  // ③ 工具自声明需审批（非危险级仍可信任渐进）
  if (requiresApproval) {
    return {
      needsConfirm: true,
      trustEligible: presetAllowsTrust(preset),
      reason: "tool-approval",
    };
  }

  // ④ 四档预设杠杆
  switch (preset) {
    case "autonomous":
      return { needsConfirm: false, trustEligible: false, reason: "auto-pass" };
    case "cautious":
      return riskClass === "risky"
        ? { needsConfirm: true, trustEligible: false, reason: "preset" }
        : { needsConfirm: false, trustEligible: false, reason: "auto-pass" };
    case "strict":
      return { needsConfirm: true, trustEligible: false, reason: "preset" };
    case "balanced":
    default:
      return riskClass === "risky"
        ? { needsConfirm: true, trustEligible: true, reason: "preset" }
        : { needsConfirm: false, trustEligible: false, reason: "auto-pass" };
  }
}

/**
 * 把四档预设映射为计划步骤级的自动确认配置（喂给 `AutoConfirmGate`）。
 *
 * 与前端 `SettingsPermissionTab.vue` 的映射保持一致，避免"UI 一套、core 一套"。
 * 注意 `destructiveOperations` 恒为 false：硬底线不因档位放开（即使 autonomous），
 * autonomous 的"自主"体现在 safe/risky 放行与高复杂度阈值上。
 *
 * @param preset 权限档位
 * @returns ExecutionConfig.autoConfirm 所需的三元组
 */
export function presetToAutoConfirm(preset: PermissionPreset): {
  safeOperations: boolean;
  destructiveOperations: boolean;
  complexityThreshold: number;
} {
  switch (preset) {
    case "autonomous":
      return { safeOperations: true, destructiveOperations: false, complexityThreshold: 10 };
    case "cautious":
      return { safeOperations: false, destructiveOperations: false, complexityThreshold: 1 };
    case "strict":
      return { safeOperations: false, destructiveOperations: false, complexityThreshold: 0 };
    case "balanced":
    default:
      return { safeOperations: true, destructiveOperations: false, complexityThreshold: 5 };
  }
}

/** 校验并归一外部传入的档位字符串（配置文件/HTTP 载荷可能是任意值） */
export function normalizePermissionPreset(value: unknown): PermissionPreset {
  return value === "autonomous" || value === "balanced" || value === "cautious" || value === "strict"
    ? value
    : DEFAULT_PERMISSION_PRESET;
}

/** 校验并归一外部传入的监督粒度字符串 */
export function normalizeSupervision(value: unknown): Supervision {
  return value === "off" || value === "step" || value === "risky-only" || value === "full"
    ? value
    : DEFAULT_SUPERVISION;
}
