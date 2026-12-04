/**
 * 记忆行为开关与运行时门禁（#220）。
 *
 * 目标是「真开关」：关闭后既不再沉淀、也不再召回跨会话记忆，
 * 而不是只把 UI 藏起来（那会让用户以为关了，实际仍在写）。
 *
 * 实现方式：server 启动时包装 core 已导出的读写入口（mainAgent / getSessionManager /
 * RagService 实例），不改 core 源码、不需要重建 dist，因此开关即时生效。
 * 所有包装都幂等：多工作区各有 RagService 实例，用 WeakSet 逐实例处理；
 * core 单例只包装一次。
 */
import { promises as fs, existsSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";

export interface MemoryBehavior {
  /** 是否允许读取 / 沉淀跨会话的全局记忆 */
  globalEnabled: boolean;
  /** 上次调整时间（毫秒）；null 表示从未调整 */
  updatedAt: number | null;
}

let behavior: MemoryBehavior = { globalEnabled: true, updatedAt: null };

/** 行为配置文件路径：优先 core 的 dataPath，dist 缺符号时按数据目录铁律回退。 */
async function behaviorFile(): Promise<string> {
  try {
    const core: any = await import("@moforge/core");
    if (typeof core.dataPath === "function") {
      return String(core.dataPath("memory-behavior.json"));
    }
  } catch {
    /* 回退到用户数据目录 */
  }
  const home = homedir();
  // 与 data-dir.ts 口径一致：新目录 ~/.moforge 优先，旧目录 ~/.ai-coding-tool 仅作回退
  if (existsSync(join(home, ".moforge"))) {
    return join(home, ".moforge", "memory-behavior.json");
  }
  return join(home, ".ai-coding-tool", "memory-behavior.json");
}

export function getBehavior(): MemoryBehavior {
  return { ...behavior };
}

/** 从磁盘加载（文件不存在 / 损坏时保持默认开启，不让开关把记忆意外关掉）。 */
export async function loadBehavior(): Promise<MemoryBehavior> {
  try {
    const file = await behaviorFile();
    if (existsSync(file)) {
      const raw = JSON.parse(await fs.readFile(file, "utf-8"));
      behavior = {
        globalEnabled: raw?.globalEnabled !== false,
        updatedAt: Number(raw?.updatedAt) || null,
      };
    }
  } catch {
    /* 配置不可读时沿用内存态，不抛错阻断设置页 */
  }
  return getBehavior();
}

/** 写入并即时切换内存态；调用方无需重启服务。 */
export async function setBehavior(enabled: boolean): Promise<MemoryBehavior> {
  const file = await behaviorFile();
  behavior = { globalEnabled: !!enabled, updatedAt: Date.now() };
  await fs.mkdir(dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(behavior, null, 2), "utf-8");
  return getBehavior();
}

/** 包装某个实例方法：开关关闭时走 blocked 分支，开启时调用原实现。 */
function gate(obj: any, key: string, blocked: (...args: any[]) => any): void {
  if (!obj || typeof obj[key] !== "function") return;
  const original = obj[key].bind(obj);
  obj[key] = (...args: any[]) => (behavior.globalEnabled ? original(...args) : blocked(...args));
}

const gatedRagServices = new WeakSet<object>();
let coreGated = false;

/**
 * 安装门禁。可在两处调用：RAG 初始化完成后（带实例）、设置页读取行为时（兜底装 core）。
 * @param rag 当前工作区的 RagService 实例，可为 null
 */
export async function installMemoryBehaviorGates(rag: any): Promise<void> {
  await loadBehavior();
  if (rag && !gatedRagServices.has(rag)) {
    gatedRagServices.add(rag);
    gate(rag, "indexUserProfile", async () => undefined);
    gate(rag, "searchUserProfile", async () => []);
  }
  if (coreGated) return;
  try {
    const core: any = await import("@moforge/core");
    if (core.mainAgent) {
      gate(core.mainAgent, "recordUserBehavior", async () => undefined);
      gate(core.mainAgent, "queryUserProfile", async () => []);
    }
    if (typeof core.getSessionManager === "function") {
      const manager = core.getSessionManager();
      gate(manager, "saveUserProfileEntry", () => undefined);
      gate(manager, "searchUserProfileEntries", () => []);
    }
    coreGated = true;
  } catch {
    /* core 不可用时门禁延后到下次调用再装 */
  }
}
