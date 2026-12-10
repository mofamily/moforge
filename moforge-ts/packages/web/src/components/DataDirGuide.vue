<script setup lang="ts">
/**
 * 数据目录强制配置弹窗（v4）：App 始终挂载，但 needsSetup=true 时叠加本弹窗。
 * 用户明确要求：Web 引导不要再做成独立全屏页，而是“打开配置弹窗”；
 * 且 bootstrap 缺失/损坏/迁移目标不完整时都必须强制打开，不允许静默进入业务界面。
 * 目录一律通过系统原生选择器获取，不提供手输框。
 */
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import { useDataDirMigration, type MigrationParams } from "../composables/useDataDirMigration";
import DataDirMigrationDialog from "./DataDirMigrationDialog.vue";

interface Status {
  needsSetup: boolean;
  setupReason?: string;
  envOverride: boolean;
  envOverridePath: string | null;
  bootstrapFile: string;
  defaultRoot: string;
  installRoot: string;
  legacyDirs: Array<{ path: string; hasData: boolean }>;
  migrationResult?: { ok: boolean; error?: string } | null;
}

type Mode = "home" | "install" | "custom";

const status = ref<Status | null>(null);
const statusError = ref("");
const checking = ref(false);
const mode = ref<Mode>("home");
const root = ref("");
const perUser = ref(true);
const submitting = ref(false);
const restarting = ref(false);
const migrateFrom = ref("");
const lastParams = ref<MigrationParams | null>(null);
const migration = useDataDirMigration();

const legacyWithData = () => status.value?.legacyDirs.filter((d) => d.hasData) || [];

/** 本弹窗遮罩 z-index=9998，普通 ElMessage 会被压在遮罩下面并被 backdrop-filter 糊掉。 */
function guideMessage(type: "success" | "warning" | "error", message: string): void {
  ElMessage({ type, message, customClass: "moforge-guide-message", duration: 5000 });
}

async function loadStatus(): Promise<void> {
  if (checking.value) return;
  checking.value = true;
  statusError.value = "";
  try {
    const res = await fetch("/api/setup/status", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    status.value = (await res.json()) as Status;
    if (status.value.migrationResult?.ok === false) {
      guideMessage("error", `上次迁移未完成：${status.value.migrationResult.error}`);
    }
  } catch (error) {
    statusError.value = error instanceof Error ? error.message : String(error);
    guideMessage("error", `无法读取引导状态：${statusError.value}`);
  } finally {
    checking.value = false;
  }
}

async function pickDir(): Promise<void> {
  try {
    const res = await fetch("/api/setup/pick-directory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { path: string | null };
    if (data.path) {
      root.value = data.path;
      mode.value = "custom";
    }
  } catch (error) {
    guideMessage("error", `目录选择失败：${String(error)}`);
  }
}

async function submit(): Promise<void> {
  if (mode.value !== "home" && !root.value) {
    guideMessage("warning", "请先选择数据目录");
    return;
  }
  if (migrateFrom.value) {
    lastParams.value = {
      sourcePath: migrateFrom.value,
      mode: mode.value,
      root: mode.value === "home" ? (status.value?.defaultRoot || "") : root.value,
      perUser: mode.value !== "home" && perUser.value,
    };
    await migration.start(lastParams.value);
    return;
  }
  submitting.value = true;
  try {
    const res = await fetch("/api/setup/data-dir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: mode.value, root: root.value, perUser: perUser.value }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean };
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    restarting.value = true;
    guideMessage("success", "配置已保存，正在重启后端…");
    setTimeout(() => location.reload(), 1500);
  } catch (error) {
    guideMessage("error", `保存失败：${String(error)}`);
    submitting.value = false;
  }
}

onMounted(loadStatus);
</script>

<template>
  <Teleport to="body">
    <div class="ddg-mask" role="alertdialog" aria-modal="true" aria-labelledby="ddg-title">
      <div class="ddg-card">
        <div class="ddg-brand">墨坊 MoForge</div>
        <h1 id="ddg-title">首次配置数据目录</h1>
        <p class="ddg-lead">
          对话记录、模型配置与 API Key 都保存在你选择的目录里。此配置为必填项，完成后会自动回到主界面；后续仍可在设置中更换。
        </p>

        <div v-if="statusError" class="ddg-warn ddg-error">
          <div>无法读取配置状态：{{ statusError }}</div>
          <button class="ddg-retry" :disabled="checking" @click="loadStatus">{{ checking ? '检测中…' : '重新检测' }}</button>
        </div>
        <div v-if="status?.setupReason" class="ddg-warn">{{ status.setupReason }}</div>

        <div v-if="status?.envOverride" class="ddg-warn">
          当前由环境变量 <code>MOFORGE_DATA_DIR</code> 接管数据目录（{{ status.envOverridePath }}），此处选择不会生效。请先取消该环境变量。
        </div>

        <div v-if="status?.legacyDirs.some((d) => d.hasData)" class="ddg-legacy">
          <div class="ddg-legacy-title">检测到旧数据</div>
          <div v-for="d in status.legacyDirs.filter((x) => x.hasData)" :key="d.path" class="ddg-legacy-item">{{ d.path }}</div>
          <div class="ddg-legacy-tip">
            选择「C 盘用户目录」后可继续使用原有数据；也可以把其中一个目录完整迁移到新位置。迁移采用“复制 → 切配置 → 重启 → 重启后清理”，重启成功前不会删除旧目录。
          </div>
          <label class="ddg-migrate" for="ddg-migrate-source">旧数据处理</label>
          <select id="ddg-migrate-source" v-model="migrateFrom" class="ddg-select">
            <option value="">不迁移，仅选择新位置</option>
            <option v-for="d in legacyWithData()" :key="d.path" :value="d.path">迁移：{{ d.path }}</option>
          </select>
        </div>

        <div class="ddg-options">
          <button class="ddg-option" :class="{ active: mode === 'home' }" @click="mode = 'home'">
            <span class="ddg-option-title">C 盘用户目录</span>
            <span class="ddg-option-desc">{{ status?.defaultRoot || '~/.moforge' }}（推荐，天然按账号隔离）</span>
          </button>
          <button class="ddg-option" :class="{ active: mode === 'install' }" @click="mode = 'install'; root = status?.installRoot || root">
            <span class="ddg-option-title">程序目录下 runData</span>
            <span class="ddg-option-desc">{{ status?.installRoot || 'runData' }}（便于整体备份与迁移）</span>
          </button>
          <button class="ddg-option" :class="{ active: mode === 'custom' }" @click="pickDir">
            <span class="ddg-option-title">自定义目录…</span>
            <span class="ddg-option-desc">{{ root || '点击后弹出系统目录选择器' }}</span>
          </button>
        </div>

        <label v-if="mode !== 'home'" class="ddg-check">
          <input v-model="perUser" type="checkbox" />
          <span>
            按用户名再建一层目录（推荐）
            <small>你选的是多个 Windows 账号都能访问的位置。为了让每个账号的对话记录、模型配置和 API Key 互不干扰，墨坊会用当前用户名再建一层（例如 runData\zhangsan\）。单用户或 U 盘便携使用可以在此关闭。</small>
          </span>
        </label>

        <div class="ddg-actions">
          <button class="ddg-primary" :disabled="submitting || restarting || !status || !!statusError" @click="submit">
            {{ restarting ? '正在重启…' : '保存并开始使用' }}
          </button>
        </div>
      </div>

      <DataDirMigrationDialog
        :state="migration.state"
        @retry="migration.retry(lastParams)"
        @rollback="migration.rollback"
        @cancel="migration.reset"
      />
    </div>
  </Teleport>
</template>

<style scoped>
.ddg-mask { position: fixed; inset: 0; z-index: 9998; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(10, 12, 20, .62); backdrop-filter: blur(3px); color: #1a1b26; overflow: auto; }
.ddg-card { width: min(680px, 100%); max-height: calc(100vh - 48px); overflow: auto; padding: 28px 32px; border-radius: 14px; background: #fff; box-shadow: 0 24px 72px rgba(0,0,0,.34); }
@media (prefers-color-scheme: dark) { .ddg-card { background: #1e1f2b; color: #e6e6f0; } }
.ddg-brand { font-size: 13px; font-weight: 700; letter-spacing: .08em; color: #6b5ce7; }
h1 { margin: 10px 0 8px; font-size: 23px; }
.ddg-lead { margin: 0 0 20px; line-height: 1.7; opacity: .78; font-size: 14px; }
.ddg-warn { padding: 12px 14px; margin-bottom: 16px; border-radius: 8px; background: #fff3cd; color: #6b4e00; font-size: 13px; line-height: 1.6; }
.ddg-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #fde8ec; color: #a1243c; }
.ddg-retry { flex: none; padding: 6px 12px; border: 1px solid currentColor; border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
.ddg-retry:disabled { opacity: .55; cursor: default; }
code { font-family: ui-monospace, Consolas, monospace; }
.ddg-legacy { padding: 12px 14px; margin-bottom: 16px; border-radius: 8px; background: #eef4ff; color: #24457a; font-size: 13px; }
.ddg-legacy-title { font-weight: 700; margin-bottom: 6px; }
.ddg-legacy-item { font-family: ui-monospace, Consolas, monospace; word-break: break-all; }
.ddg-legacy-tip { margin-top: 6px; opacity: .8; }
.ddg-migrate { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-weight: 600; cursor: pointer; }
.ddg-select { width: 100%; margin-top: 8px; padding: 9px 10px; border: 1px solid #d8dae2; border-radius: 8px; background: transparent; color: inherit; font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
.ddg-options { display: flex; flex-direction: column; gap: 10px; }
.ddg-option { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; width: 100%; padding: 14px 16px; border: 1px solid #d8dae2; border-radius: 10px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.ddg-option:hover { border-color: #6b5ce7; }
.ddg-option.active { border-color: #6b5ce7; background: rgba(107,92,231,.08); }
.ddg-option-title { font-weight: 600; font-size: 15px; }
.ddg-option-desc { font-size: 12px; opacity: .7; word-break: break-all; }
.ddg-check { display: flex; gap: 10px; margin-top: 18px; font-size: 14px; line-height: 1.5; cursor: pointer; }
.ddg-check small { display: block; margin-top: 4px; font-size: 12px; opacity: .72; line-height: 1.6; }
.ddg-actions { display: flex; justify-content: flex-end; margin-top: 24px; }
.ddg-primary { padding: 11px 22px; border: none; border-radius: 8px; background: #6b5ce7; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
.ddg-primary:disabled { opacity: .55; cursor: not-allowed; }
</style>
