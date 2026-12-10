<template>
  <div class="desktop-tab">
    <SettingCard
      title="关闭窗口行为"
      desc="决定点主窗口右上角 × 时是缩到托盘还是真正退出。此设置仅在桌面端生效，Web 页面无此概念"
      mode="instant"
    >
      <SettingRow
        title="关闭窗口时缩到托盘"
        desc="开启：点 × 隐藏到托盘，Agent 任务在后台继续跑，需从托盘菜单「退出」才真正结束。关闭：点 × 立即退出整个软件（桌宠一并关闭），正在运行的任务会被中断"
      >
        <el-switch
          :model-value="closeBehavior?.closeToTray ?? true"
          :loading="closeBehaviorLoading"
          :disabled="!hasDesktopBridge"
          @change="handleCloseBehavior"
        />
      </SettingRow>
    </SettingCard>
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
/** #283 关窗行为：默认缩托盘，false = 点 × 真正退出。 */
const closeBehavior = ref<{ closeToTray: boolean } | null>(null);
const closeBehaviorLoading = ref(false);

onMounted(async () => {
  // #284 审查：两个 IPC 读取互不依赖，各自兜底。否则 getCloseBehavior 一旦 reject，
  // async onMounted 中断，后面的桌宠状态永远加载不出来（开关显示假值）。
  if (desktop?.getCloseBehavior) {
    try {
      closeBehavior.value = await desktop.getCloseBehavior();
    } catch {
      /* 读失败保持默认 true（缩托盘） */
    }
  }
  if (desktop?.petGetState) {
    try {
      petState.value = await desktop.petGetState();
    } catch {
      /* 读失败保持默认值 */
    }
  }
});

async function handleCloseBehavior(v: boolean | string | number) {
  if (!desktop?.setCloseBehavior) return;
  closeBehaviorLoading.value = true;
  try {
    closeBehavior.value = await desktop.setCloseBehavior(Boolean(v));
  } finally {
    closeBehaviorLoading.value = false;
  }
}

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
