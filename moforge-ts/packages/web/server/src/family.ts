// 墨坊家族接入：令牌只归本产品，注册/心跳/摘除均以真实服务进程和实际端口为边界。
import fs from "node:fs/promises";
import path from "node:path";
import { resolveDataDir } from "@moforge/core";
import {
  atomicWrite,
  defineCapability,
  familyCall,
  FAMILY_CAPABILITIES,
  heartbeat,
  newToken,
  register,
  SOFTWARE,
  unregister,
  type Software,
} from "@mofamily/kernel";

export const FAMILY_PRODUCT_ID = SOFTWARE.find((id): id is "mofang" => id === "mofang")!;
const HEARTBEAT_MS = 30_000;

export { resolveDataDir as resolveFamilyDataDir };

export function registryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const registry = env.MOFORGE_REGISTRY ?? env.MOFANG_REGISTRY;
  if (registry === "1") return true;
  if (registry === "0") return false;
  // v3 §6：DATA_DIR 现在每个正常用户都会设置，不能再用它推断"隔离测试"。
  if (env.MOFORGE_ISOLATED === "1") return false;
  return !env.NODE_TEST_CONTEXT;
}

export async function ensureFamilyToken(dataDir: string): Promise<string> {
  const file = path.join(dataDir, "token");
  await fs.mkdir(dataDir, { recursive: true });
  const current = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const token = current?.trim() || newToken();
  if (current !== token) {
    await atomicWrite(file, token, { mode: 0o600 });
  }
  // 即使令牌早已存在，也收紧历史文件权限；Windows 上 chmod 仅映射只读位。
  await fs.chmod(file, 0o600);
  return token;
}

export interface FamilyRegistry {
  instanceId: string;
  stop(): Promise<void>;
}

/** 在 listen 回调中调用；port 必须是 httpServer.address() 报告的实际端口。 */
export async function startFamilyRegistry(options: {
  port: number;
  dataDir: string;
  version: string;
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
  heartbeatMs?: number;
}): Promise<FamilyRegistry> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((message: string) => console.warn(`[mofang:family] ${message}`));
  if (!registryEnabled(env)) return { instanceId: "", stop: async () => {} };

  const manifest = defineCapability({
    id: FAMILY_PRODUCT_ID,
    name: "墨坊 MoForge",
    version: options.version,
    port: options.port,
    capabilities: [
      FAMILY_CAPABILITIES.localAiWorkbench,
      FAMILY_CAPABILITIES.familyHealth,
      FAMILY_CAPABILITIES.contentRefine,
      FAMILY_CAPABILITIES.modelChat,
    ],
    dataDir: options.dataDir,
  });
  const result = await register(manifest, { env });
  if (!result.ok) {
    log(`registry 注册失败：${result.error || "unknown"}`);
    return { instanceId: manifest.instanceId, stop: async () => {} };
  }

  let stopped = false;
  let pendingHeartbeat: Promise<void> | null = null;
  const beat = (): void => {
    if (stopped || pendingHeartbeat) return;
    pendingHeartbeat = (async () => {
      const current = await heartbeat(FAMILY_PRODUCT_ID, { env, instanceId: manifest.instanceId });
      if (!current.ok) log(`registry 心跳失败：${current.error || "unknown"}`);
    })().catch((error) => {
      log(`registry 心跳异常：${String(error)}`);
    }).finally(() => {
      pendingHeartbeat = null;
    });
  };
  const timer = setInterval(beat, options.heartbeatMs ?? HEARTBEAT_MS);
  timer.unref?.();

  try {
    const response = await familyCall({
      productId: FAMILY_PRODUCT_ID,
      path: "/family/health",
      env,
      timeoutMs: 3000,
    });
    if (!response.ok) {
      log(`familyCall 自检失败：${response.error || `HTTP ${response.status}`}`);
    }
  } catch (error) {
    log(`familyCall 自检失败：${String(error)}`);
  }

  return {
    instanceId: manifest.instanceId,
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      await pendingHeartbeat;
      const removed = await unregister(FAMILY_PRODUCT_ID, { env, instanceId: manifest.instanceId });
      if (!removed.ok) log(`registry 摘除失败：${removed.error || "unknown"}`);
    },
  };
}
