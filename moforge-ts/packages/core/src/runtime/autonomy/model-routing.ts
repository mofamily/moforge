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
 * 选择心跳轮模型：免费 provider（freeProviderPrefix 前缀）优先；全部不可用时回退
 * activeProvider（付费但保心跳可用），并把 isFree=false 传给调用方落库。
 * 返回 null 表示配置中无任何可用 provider（调用方跳过本轮并记录）。
 */
export async function selectTickModel(
  freeProviderPrefix: string,
  logger: AutonomyLogger,
): Promise<TickModelSelection | null> {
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

  for (const cand of candidates) {
    const p = all[cand.id];
    if (!p?.baseURL || !p?.model) continue;
    try {
      // 墨桥转发口是 OpenAI 兼容端点，按官方文档"自定义端点"用法：openai 预设 + customBaseURL
      const provider = createProvider("openai", p.apiKey || "placeholder", p.model, p.baseURL);
      if (!cand.isFree) {
        logger.warn(LOG_SCOPE, `心跳回退到付费 provider：${cand.id}（无可用免费通道时发生）`);
      }
      return { provider, providerId: cand.id, model: p.model, isFree: cand.isFree };
    } catch (err) {
      // 单个 provider 构造失败（如 baseURL 非法）不阻塞候选链（non-fatal，已记录）
      logger.warn(LOG_SCOPE, `provider ${cand.id} 构造失败，尝试下一个候选`, err);
    }
  }
  return null;
}
