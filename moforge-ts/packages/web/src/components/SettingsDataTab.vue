<template>
  <div class="data-tab">
    <SettingCard title="存储位置" desc="本地数据存储位置">
      <!-- #151：「当前工作目录」已移除——工作目录是会话级绑定信息（左栏「项目文件」区可随时切换），
           不属于全局设置；此前在此展示造成「设置里能改工作目录」的误解。 -->

      <!-- #1210：存储路径与更换目录合并为一行；更换是高风险操作（迁移数据库 + 强制重启），用红色警示 -->
      <SettingRow title="本地存储路径" desc="配置 / 消息历史 / 任务快照 / 变更日志均在此，不上云。更换目录会迁移全部数据并强制重启软件，请谨慎">
        <div class="path-change-row">
          <input class="path-input" :value="dataDir || '读取中…'" readonly />
          <button class="change-btn danger" :disabled="!dataDir || envOverride" @click="handleChangeDir">
            更换数据目录…
          </button>
        </div>
      </SettingRow>
      <div v-if="envOverride" class="path-warn">当前由环境变量 MOFORGE_DATA_DIR 接管，更换目录前请先取消该环境变量。</div>
    </SettingCard>

    <SettingCard
      title="数据库明细"
      desc="只读查看当前数据目录下 sessions.db 的表与行数；删除会话前后刷新即可确认对应数据确实已清除"
    >
      <DbViewer />
    </SettingCard>

    <SettingCard title="危险操作" desc="请谨慎执行以下操作">
      <SettingRow title="清空本地缓存" desc="清空后所有 localStorage 配置会重置（后端 config.json 不受影响），用于排查 UI bug">
        <button class="danger-btn" @click="handleClearLocalStorage">清空缓存</button>
      </SettingRow>
    </SettingCard>

    <DataDirMigrationDialog
      :state="migration.state"
      @retry="migration.retry(lastParams)"
      @rollback="migration.rollback"
      @cancel="migration.reset"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { useProjectStore } from "../stores/project";
import { useDataDirMigration, type MigrationParams } from "../composables/useDataDirMigration";
import DataDirMigrationDialog from "./DataDirMigrationDialog.vue";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";
import DbViewer from "./DbViewer.vue";

const projectStore = useProjectStore();
const dataDir = ref("");
const envOverride = ref(false);
const lastParams = ref<MigrationParams | null>(null);
const migration = useDataDirMigration();

onMounted(async () => {
  try {
    const res = await fetch("/api/setup/status");
    if (!res.ok) return;
    const data = (await res.json()) as { dataDir?: string; envOverride?: boolean };
    dataDir.value = data.dataDir || "";
    envOverride.value = data.envOverride === true;
  } catch {
    /* 状态读取失败时保留空值，按钮保持禁用 */
  }
});

const DESKTOP_STEP_LABELS = [
  "",
  "第 1/5 步：正在备份原目录…",
  "第 2/5 步：正在复制数据到新目录…",
  "第 3/5 步：正在更新配置…",
  "第 4/5 步：正在重启软件…",
  "第 5/5 步：重启后清理原目录…",
];

async function handleChangeDir(): Promise<void> {
  try {
    // 桌面端：主进程先停后端再搬库，避免 Windows 下SQLite 句柄占用（v3 §14.4）
    const bridge = window.moforgeDesktop;
    const picked = bridge?.isDesktop
      ? await bridge.pickDirectory()
      : ((await (await fetch("/api/system/pick-directory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })).json()) as { path: string | null }).path;
    if (!picked) return;
    await ElMessageBox.confirm(
      `将把 ${dataDir.value} 的全部数据迁移到：\n${picked}\n\n迁移前自动备份，复制完成后切配置并重启；只有重启成功后才会清理原目录。`,
      "更换数据目录",
      { confirmButtonText: "开始迁移", cancelButtonText: "取消", type: "warning" },
    );

    if (bridge?.isDesktop) {
      const s = migration.state;
      s.locked = true;
      s.status = "running";
      s.error = "";
      s.step = 0;
      const off = bridge.onMigrationProgress((step) => {
        s.step = step;
        s.label = DESKTOP_STEP_LABELS[step] || "";
      });
      try {
        const result = await bridge.migrateDataDir({ sourcePath: dataDir.value, root: picked, perUser: true });
        if (!result.ok) throw new Error(result.error || "迁移失败");
        s.step = 5;
        s.label = DESKTOP_STEP_LABELS[5];
        s.status = "done";
      } catch (error) {
        s.status = "error";
        s.error = String(error);
      } finally {
        off();
      }
      return;
    }

    lastParams.value = { sourcePath: dataDir.value, mode: "custom", root: picked, perUser: true };
    await migration.start(lastParams.value);
  } catch (error) {
    if (error === "cancel" || (error instanceof Error && error.message === "cancel")) return;
    ElMessage.error(`发起迁移失败：${String(error)}`);
  }
}

async function handleClearLocalStorage() {
  try {
    await ElMessageBox.confirm("确认清空所有 localStorage 缓存？（后端 ~/.moforge/config.json 不受影响）", "清空缓存", {
      confirmButtonText: "清空",
      cancelButtonText: "取消",
      type: "warning",
    });
  } catch {
    return; // 用户取消
  }
  for (const k of ["mofang-config", "mofang-theme", "mofang-ui-version", "mofang-auth-token", "aitool-config", "ai-tool-theme", "ai-tool-ui-version", "v3-file-ratio"]) {
    localStorage.removeItem(k);
  }
  ElMessage.success("已清空，页面即将刷新");
  location.reload();
}
</script>

<style scoped>
.data-tab { display: flex; flex-direction: column; gap: 20px; }

.path-input {
  width: 260px;
  height: 36px;
  padding: 0 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 13px;
  font-family: var(--font-mono, monospace);
  outline: none;
}

.path-change-row { display: flex; align-items: center; gap: 10px; width: 100%; }
.path-change-row .path-input { flex: 1; min-width: 0; }
.change-btn.danger {
  background: #f56c6c; color: #fff; border: 1px solid #f56c6c; font-weight: 600;
}
.change-btn.danger:hover:not(:disabled) { background: #f78989; border-color: #f78989; }
.change-btn.danger:disabled { opacity: 0.5; cursor: not-allowed; }
.change-btn { height: 34px; padding: 0 16px; border: 1px solid var(--border); border-radius: 8px; background: transparent; color: var(--text-primary); cursor: pointer; font-size: 13px; }
.change-btn:disabled { opacity: .5; cursor: not-allowed; }
.path-warn { margin-top: 8px; color: var(--danger); font-size: 12px; line-height: 1.6; }

.danger-btn {
  height: 34px;
  padding: 0 16px;
  background: transparent;
  color: var(--danger);
  border: 1px solid var(--danger);
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  transition: all 0.15s;
}
.danger-btn:hover {
  background: rgba(var(--danger-rgb, 224, 68, 94), 0.08);
}
</style>
