/**
 * 心跳车道模型路由（REQ-F5）：优先墨桥免费模型，零成本心跳。
 *
 * 关键约束（design.md §13#4）：providers 有数组/Record 双形态且 apiKey 可能加密，
 * 必须经 configStore.load() 读取（自动解密+格式探测），禁止裸读 config.json。
 */
import { configStore } from "../../config/config-persistence";
import { createProvider } from "../../llm/providers";
import type { LLMProvider } from "../../types/llm";
import type { AutonomyLogger } from "../../types/autonomy.types";
import { LOG_SCOPE } from "./constants";

/** 选中的心跳模型（provider 为 OpenAI 兼容流式 provider，与用户主循环同一套协议） */
export interface TickModelSelection {
  provider: LLMProvider;
  providerId: string;
  model: string;
  /** 是否为墨桥免费通道（false = 走了回退链，调用方应记录并考虑暂停心跳） */
  isFree: boolean;
}

/**
 * 构建心跳轮候选链（M4 加固）：免费 provider（freeProviderPrefix 前缀）优先，其后付费，
 * activeProvider 末位兜底。逐个构造（baseURL 非法等构造失败跳过并记日志）。
 * 调用方（tick-lane）逐候选尝试：上游 401/网络失败换下一个——单 provider 挂掉不再让整轮心跳 error。
 */
export async function listTickModels(
  freeProviderPrefix: string,
  logger: AutonomyLogger,
): Promise<TickModelSelection[]> {
  const cfg = await configStore.load();
  const all = cfg.providers ?? {};
  const freeIds = Object.keys(all)
    .filter((id) => id.startsWith(freeProviderPrefix))
    .sort();
  const paidIds = Object.keys(all)
    .filter((id) => !id.startsWith(freeProviderPrefix))
    .sort();

  const candidates: Array<{ id: string; isFree: boolean }> = [
    ...freeIds.map((id) => ({ id, isFree: true })),
    ...paidIds.map((id) => ({ id, isFree: false })),
  ];
  // 回退链末位：activeProvider 即使不在候选里（理论上不会）也兜底一次
  if (cfg.activeProvider && !candidates.some((c) => c.id === cfg.activeProvider)) {
    candidates.push({ id: cfg.activeProvider, isFree: freeIds.includes(cfg.activeProvider) });
  }

  const selections: TickModelSelection[] = [];
  for (const cand of candidates) {
    const p = all[cand.id];
    if (!p?.baseURL || !p?.model) continue;
    try {
      // 墨桥转发口是 OpenAI 兼容端点，按官方文档"自定义端点"用法：openai 预设 + customBaseURL
      const provider = createProvider("openai", p.apiKey || "placeholder", p.model, p.baseURL);
      if (!cand.isFree) {
        logger.warn(LOG_SCOPE, `心跳候选含付费 provider：${cand.id}（免费通道不可用时启用）`);
      }
      selections.push({ provider, providerId: cand.id, model: p.model, isFree: cand.isFree });
    } catch (err) {
      // 单个 provider 构造失败（如 baseURL 非法）不阻塞候选链（non-fatal，已记录）
      logger.warn(LOG_SCOPE, `provider ${cand.id} 构造失败，尝试下一个候选`, err);
    }
  }
  return selections;
}

/**
 * 选择心跳轮模型（M4 前行为保留：候选链首位）。推荐用 listTickModels 逐候选尝试——
 * 单 provider 上游失败（401/网络）时 tick-lane 会换下一个，心跳轮不再整轮 error。
 */
export async function selectTickModel(
  freeProviderPrefix: string,
  logger: AutonomyLogger,
): Promise<TickModelSelection | null> {
  return (await listTickModels(freeProviderPrefix, logger))[0] ?? null;
}
