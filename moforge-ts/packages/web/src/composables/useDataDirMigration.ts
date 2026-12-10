/**
 * 数据目录迁移状态机（v3 §8.1，v4 修订）：只负责 UI 状态与 API 调度，
 * 所有 fs 操作在服务端 services/data-dir-migration.ts。
 *
 * v4 交互：复制 → 切配置 → 重启 → 重启后清理原目录。
 * 前端只在最后一步调用 /api/setup/migrate/cleanup，绝不自己碰文件。
 */
import { reactive } from "vue";

export interface MigrationParams {
  sourcePath: string;
  mode: "home" | "install" | "custom";
  root: string;
  perUser: boolean;
}

export interface MigrationUiState {
  step: number;
  total: number;
  label: string;
  status: "idle" | "running" | "done" | "error";
  error: string;
  locked: boolean;
  /** cleanup 阶段不允许再“回滚配置”，重试也只重试清理 */
  phase: "idle" | "migrate" | "cleanup" | "done";
}

const STEP_LABELS = [
  "",
  "第 1/5 步：正在备份原目录…",
  "第 2/5 步：正在复制数据到新目录…",
  "第 3/5 步：正在更新配置…",
  "第 4/5 步：正在重启软件…",
  "第 5/5 步：重启后清理原目录…",
];

async function post(path: string, body: unknown): Promise<any> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String(data.error || `HTTP ${res.status}`));
  return data;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useDataDirMigration() {
  const state = reactive<MigrationUiState>({
    step: 0,
    total: 5,
    label: "",
    status: "idle",
    error: "",
    locked: false,
    phase: "idle",
  });

  function setStep(step: number): void {
    state.step = step;
    state.label = STEP_LABELS[step] || "";
  }

  /** server 会在阶段 A 完成后主动退出，fetch 可能以 TypeError 结束；用轮询判定真实结果 */
  async function waitForRestart(timeoutMs = 90_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch("/api/setup/status", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { needsSetup?: boolean };
          if (data.needsSetup === false) return;
        }
      } catch {
        /* 重启窗口内连接会断，继续等 */
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    throw new Error("等待后端重启超时，请检查后端日志");
  }

  /** 阶段 C：重启成功后再调接口删源；服务端会二次校验当前数据目录 */
  async function cleanup(): Promise<void> {
    state.phase = "cleanup";
    state.status = "running";
    state.error = "";
    state.locked = true;
    try {
      setStep(5);
      const data = await post("/api/setup/migrate/cleanup", {});
      if (data?.result && data.result.ok === false) {
        throw new Error(String(data.result.error || "清理原目录失败"));
      }
      state.status = "done";
    } catch (error) {
      state.status = "error";
      state.error = errorMessage(error);
    }
  }

  async function start(params: MigrationParams): Promise<void> {
    state.phase = "migrate";
    state.status = "running";
    state.error = "";
    state.locked = true;
    try {
      setStep(1);
      const prepared = await post("/api/setup/migrate/prepare", {
        sourcePath: params.sourcePath,
        root: params.root,
        perUser: params.perUser,
      });
      if (!prepared?.plan) throw new Error("迁移预检未返回计划");

      setStep(2);
      let accepted = false;
      try {
        const result = await post("/api/setup/migrate/stage", params);
        accepted = result?.ok === true;
      } catch (error) {
        // 后端主动退出导致的网络中断不是失败
        if (error instanceof TypeError) accepted = true;
        else throw error;
      }
      if (!accepted) throw new Error("数据暂存未成功");

      setStep(3);
      // 配置写入已在 stage 内完成；留一点时间让 marker/result 落盘可见
      await new Promise((resolve) => setTimeout(resolve, 120));

      setStep(4);
      await waitForRestart();

      await cleanup();
      // TS 控制流会把 reactive 字段窄化到前面赋的 "running"，实际状态由后端/异步回调改写。
      if ((state.status as string) === "done") location.reload();
    } catch (error) {
      state.status = "error";
      state.error = errorMessage(error);
      state.locked = true;
    }
  }

  async function rollback(): Promise<void> {
    // 新目录已启用后不能回滚配置指针；旧目录仍保留，用户只需关掉弹窗继续用。
    if (state.phase === "cleanup") {
      reset();
      return;
    }
    try {
      await post("/api/setup/migrate/abort", {});
      location.reload();
    } catch (error) {
      state.status = "error";
      state.error = `回滚失败：${errorMessage(error)}`;
    }
  }

  function retry(last: MigrationParams | null): void {
    if (state.phase === "cleanup") {
      void cleanup();
      return;
    }
    state.status = "idle";
    state.error = "";
    state.locked = false;
    state.phase = "idle";
    if (last) void start(last);
  }

  function reset(): void {
    state.step = 0;
    state.label = "";
    state.status = "idle";
    state.error = "";
    state.locked = false;
    state.phase = "idle";
  }

  return { state, start, cleanup, rollback, retry, reset };
}
