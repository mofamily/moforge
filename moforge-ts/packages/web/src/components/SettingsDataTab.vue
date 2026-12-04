<template>
  <div class="data-tab">
    <SettingCard title="存储位置" desc="本地数据存储位置">
      <!-- #151：「当前工作目录」已移除——工作目录是会话级绑定信息（左栏「项目文件」区可随时切换），
           不属于全局设置；此前在此展示造成「设置里能改工作目录」的误解。 -->

      <SettingRow title="本地存储路径" desc="包含配置、消息历史、Agent 任务快照与变更日志，不上云">
        <input class="path-input" value="~/.moforge" readonly />
      </SettingRow>
    </SettingCard>

    <SettingCard
      title="数据库明细"
      desc="只读查看 ~/.moforge/sessions.db 的表与行数；删除会话前后刷新即可确认对应数据确实已清除"
    >
      <DbViewer />
    </SettingCard>

    <SettingCard title="危险操作" desc="请谨慎执行以下操作">
      <SettingRow title="清空本地缓存" desc="清空后所有 localStorage 配置会重置（后端 config.json 不受影响），用于排查 UI bug">
        <button class="danger-btn" @click="handleClearLocalStorage">清空缓存</button>
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { ElMessage, ElMessageBox } from "element-plus";
import { useProjectStore } from "../stores/project";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";
import DbViewer from "./DbViewer.vue";

const projectStore = useProjectStore();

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
