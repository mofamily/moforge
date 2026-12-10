/**
 * TICK Handling 提示词段与心跳输入组装（design.md §9）。
 *
 * 非侵入关键：本模块的提示词不进入 system-prompt.ts，而是经
 * buildSystemPrompt 的第四参数 systemPromptSuffix 在请求时追加（追加式注入）。
 */

/** TICK Handling 系统段（design.md §9.1）：给模型"时间流逝+完全处置权"，灵魂在"允许沉默" */
export function buildTickHandlingSection(): string {
  return `
## TICK Handling（自主心跳轮专属规则）
TICK 只代表时间流逝，不是用户消息。没有固定任务——你可以保持沉默、检查目标进展、
使用只读工具做一件小的核查动作、记录一条观察，或通知用户（受预算约束）。
不要把历史上下文里的旧消息当作新请求。

判断要不要行动的优先级：活跃目标 > 到期提醒 > 近期未决事项 > 沉默。
行动前先看[边界卡片]：白名单外的动作不要尝试，也不要重复尝试已知会失败的动作。
回复要求：默认沉默（空回复即沉默）；确有需要记录的结论时用一两句话写清，供下一轮参考。
无论是否行动，最终回复末尾必须追加一行自评注释（供调度器自适应，格式严格）：
<!--tick-verdict {"value":"high|low|none","reason":"一句话"}-->
value 含义：high=本轮对用户或目标产生了实际价值；low=尝试了但未产出；none=本轮仅待命。

目标核查（[活跃目标]里的条目带 id）：若本轮核查/推进了某个目标，在自评 JSON 里加 goal 字段汇报（可选）：
<!--tick-verdict {"value":"high","reason":"...","goal":{"id":"<活跃目标 id>","progress":"一句话进展","done":false,"nextCheckMinutes":60}}-->
done=true 表示目标已达成（状态收口）；progress 会被追加进目标进展记录；nextCheckMinutes（1-1440）为建议的下轮复查推迟分钟数，省略则按默认节奏。只汇报[活跃目标]里列出的 id。`;
}

/** 心跳轮上下文行（注入用户消息，体积控制在极小——tick 成本的主要旋钮） */
export interface TickContextLines {
  /** 首行完整 TICK 输入，如 "TICK 2026-11-22 18:30:00" */
  tickLine: string;
  recentNotes: string[];
  activeGoals: string[];
  capabilityCard: string;
  boundaryCard: string;
  budgetSnapshot: string;
}

/** 组装心跳轮用户消息：一行 TICK 输入 + 极小上下文块（design.md §3.1"一行时间戳"哲学） */
export function buildTickUserContent(lines: TickContextLines): string {
  const parts: string[] = [];
  parts.push(lines.tickLine);
  if (lines.recentNotes.length > 0) {
    parts.push(`\n[近期自主轮]\n${lines.recentNotes.map((n) => `- ${n}`).join("\n")}`);
  }
  if (lines.activeGoals.length > 0) {
    parts.push(`\n[活跃目标]\n${lines.activeGoals.map((g) => `- ${g}`).join("\n")}`);
  }
  parts.push(`\n${lines.capabilityCard}`);
  parts.push(`\n${lines.boundaryCard}`);
  parts.push(`\n[通知预算] ${lines.budgetSnapshot}`);
  return parts.join("\n");
}

/** 能力卡片（M1 简版：工具白名单；M5 扩展成功率自知，REQ-E1） */
export function buildCapabilityCard(toolNames: string[]): string {
  return `[能力卡片] 心跳轮可用工具（只读）：${toolNames.join("、") || "（无）"}。`;
}

/** 边界卡片（M1 简版；M5 扩展 trust_grants 与审批规则自知，REQ-E2） */
export function buildBoundaryCard(cfg: { quietHours: boolean; budgetLeft: number }): string {
  const quiet = cfg.quietHours ? "当前处于免打扰时段（通知会降级为仅记录）" : "当前可正常通知用户";
  return `[边界卡片] 心跳轮只能使用上述只读工具；写文件/执行命令等动作不可用（会静默失败）。
${quiet}。今日主动通知剩余额度：${cfg.budgetLeft}。自立目标需用户确认后才生效。`;
}
