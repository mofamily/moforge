/**
 * Trace round header。
 *
 * 导出符号：TraceRoundHeader。
 *
 * 创建于 2026-10-17 23:59:40。
 */

/**
 * 一轮 Agent 对话的轨迹「组头」聚合（能力 B，#161 两层加载）。
 *
 * 由 SQL 按分组键聚合 `agent_trace` 得到，**不含任何明细 entry_json**：
 * 组头一次返回全部轮（每轮一行、体积 KB 级），明细在用户展开某轮时再按
 * `roundId`（老数据回退 `day`+`turn`）单独拉取。
 *
 * 存在的意义：旧实现一次拉「最旧 1000 条全量明细」，既把最新轮次截掉（悬崖），
 * 又为了渲染默认折叠的组头而传输数 MB 从不展示的内容；token 汇总也因此只统计
 * 已加载的那部分、长期偏小。改为聚合后两个问题一并消除。
 */
export interface TraceRoundHeader {
  /** 分组键：有 roundId 时即 roundId；老数据回退 `day#turn#userQuestion`，与前端既有分组口径一致 */
  key: string;
  /** 本轮唯一标识（老数据为 null） */
  roundId: string | null;
  /** 第几轮用户对话（取该组内最大 round/turn；老数据回退 turn 值） */
  round: number;
  /** 该轮所在日期 YYYY-MM-DD（组头时间展示用） */
  day: string;
  /** 本轮用户提问原文（老数据可能为空串） */
  question: string;
  /** 该轮轨迹总条数 */
  total: number;
  /** 工具调用条数 */
  tools: number;
  /** 失败的工具调用条数（entry_json.success = 0） */
  failed: number;
  /** 各 kind 条数，供前端 kind 筛选器在不加载明细的情况下算出该轮命中数 */
  byKind: Record<string, number>;
  /** 该轮最后一条轨迹的时间戳（ISO，组间倒序依据） */
  lastTs: string;
  /** 该轮 token 汇总（老数据无 tokenUsage 时计 0） */
  tokens: { prompt: number; completion: number; cache: number; total: number };
}
