<template>
  <div class="desktop-tab">
    <SettingCard
      title="桌宠 · 墨滴仔"
      desc="墨坊桌面端的桌面陪伴功能。默认关闭；开启后出现在桌面右下角，可拖拽、单击互动、右键更多。两级关闭都会立即销毁窗口——没有隐藏的后台进程"
      mode="instant"
    >
      <SettingRow
        title="启用桌宠"
        desc="总开关：关闭时不创建窗口、零资源占用，托盘菜单也不出现桌宠项。首次开启时墨滴仔会打招呼引导"
      >
        <el-switch :model-value="petState?.enabled ?? false" :loading="petLoading" @change="handleEnabled" />
      </SettingRow>
      <SettingRow
        title="显示墨滴仔"
        desc="隐身时会播一段告别动画然后销毁窗口；重新显示即时重建。显隐状态会记住，重启按上次恢复"
      >
        <el-switch
          :model-value="petState?.visible ?? true"
          :disabled="!petState?.enabled"
          @change="handleVisible"
        />
      </SettingRow>
    </SettingCard>
    <SettingCard title="桌面能力" desc="以下能力仅在墨坊桌面端可用，浏览器访问 Web 版时本页隐藏" mode="instant">
      <SettingRow title="目录选择" desc="会话工作目录经系统原生目录对话框选择（不弹浏览器文件夹选择 hack）">
        <span class="desktop-hint">{{ hasDesktopBridge ? "可用" : "不可用" }}</span>
      </SettingRow>
      <SettingRow title="系统通知" desc="任务完成/失败经系统通知提醒，点击通知可跳转到对应会话（开关在 Agent 页）">
        <span class="desktop-hint">{{ hasDesktopBridge ? "可用" : "不可用" }}</span>
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

/** 桌面端专属设置走桌面壳 IPC（~/.moforge/pet.json），不经服务端 settings 管线：
 *  桌宠窗口由主进程创建/销毁，配置读写必须即时直达主进程，绕开服务进程。 */
const desktop = window.moforgeDesktop;
const hasDesktopBridge = Boolean(desktop);
const petState = ref<{ enabled: boolean; visible: boolean } | null>(null);
const petLoading = ref(false);

onMounted(async () => {
  if (!desktop?.petGetState) return;
  petState.value = await desktop.petGetState();
});

async function handleEnabled(v: boolean | string | number) {
  if (!desktop?.petSetEnabled) return;
  petLoading.value = true;
  try {
    await desktop.petSetEnabled(Boolean(v));
    petState.value = await desktop.petGetState();
  } finally {
    petLoading.value = false;
  }
}

async function handleVisible(v: boolean | string | number) {
  if (!desktop?.petSetVisible) return;
  await desktop.petSetVisible(Boolean(v));
  petState.value = await desktop.petGetState();
}
</script>

<style scoped>
.desktop-tab { display: flex; flex-direction: column; gap: 20px; }
.desktop-hint {
  font-size: 12px;
  color: var(--text-muted);
}
</style>
