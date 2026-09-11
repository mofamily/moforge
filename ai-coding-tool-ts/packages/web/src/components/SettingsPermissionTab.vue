<template>
  <div class="perm-tab">
    <SettingCard title="权限预设" desc="选一个档位，决定 Agent 自动执行多少、需要你确认多少">
      <div class="preset-list">
        <label
          v-for="opt in presetOptions"
          :key="opt.value"
          class="preset-option"
          :class="{ active: permissionPreset === opt.value }"
        >
          <input
            type="radio"
            :value="opt.value"
            v-model="permissionPreset"
            @change="handlePresetChange"
          />
          <div class="preset-text">
            <div class="preset-name">{{ opt.name }}</div>
            <div class="preset-desc">{{ opt.desc }}</div>
          </div>
          <span class="preset-check" v-if="permissionPreset === opt.value">
            <el-icon><Check /></el-icon>
          </span>
        </label>
      </div>

      <div class="current-hint">
        当前档位：<strong>{{ currentPresetName }}</strong>
        <span>{{ currentPresetHint }}</span>
      </div>
    </SettingCard>

    <SettingCard title="硬底线" desc="任何档位都无法降级，避免误以为「完全授权」能绕过关键确认">
      <div class="bottomline">
        <span class="bottomline-icon">🛡</span>
        <div>
          <div class="bottomline-title">硬底线（任何档位都不可关闭）</div>
          <div class="bottomline-desc">
            删除文件、git commit / push、命令黑名单（rm -rf / 等）永远需要你逐次确认，且不接受「记住此授权」。
          </div>
        </div>
      </div>
    </SettingCard>

    <SettingCard title="监督粒度" desc="在档位之上额外加强监督，只会更严、不会更松；不确定就保持默认">
      <div class="preset-list">
        <label
          v-for="opt in supervisionOptions"
          :key="opt.value"
          class="preset-option"
          :class="{ active: supervision === opt.value }"
        >
          <input
            type="radio"
            :value="opt.value"
            v-model="supervision"
            @change="handleSupervisionChange"
          />
          <div class="preset-text">
            <div class="preset-name">{{ opt.name }}</div>
            <div class="preset-desc">{{ opt.desc }}</div>
          </div>
          <span class="preset-check" v-if="supervision === opt.value">
            <el-icon><Check /></el-icon>
          </span>
        </label>
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";

const settingsStore = useSettingsStore();

type Preset = 'autonomous' | 'balanced' | 'cautious' | 'strict';
type Supervision = 'off' | 'step' | 'risky-only' | 'full';

const permissionPreset = ref<Preset>(settingsStore.settings.permissionPreset || 'balanced');
const supervision = ref<Supervision>(settingsStore.settings.supervision || 'step');

// 文案与 core/agent/permission-policy.ts 的 resolveToolGate 严格对应，避免"UI 说一套、执行另一套"
const presetOptions = [
  {
    value: 'autonomous',
    name: '完全授权（激进）',
    desc: '读、写、执行命令全部自动放行；仅硬底线（删除 / git 推送 / 命令黑名单）会中断。',
  },
  {
    value: 'balanced',
    name: '常用授权（默认）',
    desc: '查询类直接执行；写文件 / 改文件 / 跑命令首次弹确认，勾选「记住」后本会话同类不再打断。',
  },
  {
    value: 'cautious',
    name: '保守模式',
    desc: '查询类直接执行；写文件 / 改文件 / 跑命令每次都要确认，不提供「记住」。',
  },
  {
    value: 'strict',
    name: '全部确认（最严）',
    desc: '包括读文件、搜索在内，每个工具调用都需要你手动确认。',
  },
] as const;

const supervisionOptions = [
  { value: 'off', name: '关闭（仅按档位裁决）', desc: '计划模式下不再逐步确认，只保留硬底线中断。' },
  { value: 'step', name: '每步确认（默认）', desc: '计划模式下每个步骤开始前确认；工具级仍按上面的档位裁决。' },
  { value: 'risky-only', name: '风险操作强制确认', desc: '写 / 执行类操作一律确认，忽略已记住的授权。' },
  { value: 'full', name: '逐操作确认', desc: '每个工具调用都确认，忽略已记住的授权（比 strict 更强的临时管控）。' },
] as const;

const currentPresetName = computed(
  () => presetOptions.find((o) => o.value === permissionPreset.value)?.name || permissionPreset.value
);
const currentPresetHint = computed(() => {
  switch (permissionPreset.value) {
    case 'autonomous': return ' 高自动化，高风险。适合熟悉 Agent 行为的用户。';
    case 'balanced': return ' 推荐。写操作首次确认后即可放手，兼顾效率与可控。';
    case 'cautious': return ' 低自动化，频繁打断。适合你不熟悉的代码库。';
    case 'strict': return ' 极低自动化，每个工具都要拍板。适合敏感操作场景。';
    default: return '';
  }
});

function handlePresetChange() {
  settingsStore.settings.permissionPreset = permissionPreset.value;
  switch (permissionPreset.value) {
    case 'autonomous':
      settingsStore.settings.execution.autoConfirmSafe = true;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 10;
      supervision.value = 'off';
      break;
    case 'balanced':
      settingsStore.settings.execution.autoConfirmSafe = true;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 5;
      supervision.value = 'step';
      break;
    case 'cautious':
      settingsStore.settings.execution.autoConfirmSafe = false;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 1;
      supervision.value = 'step';
      break;
    case 'strict':
      settingsStore.settings.execution.autoConfirmSafe = false;
      settingsStore.settings.execution.autoConfirmDestructive = false;
      settingsStore.settings.execution.complexityThreshold = 0;
      supervision.value = 'full';
      break;
  }
  settingsStore.settings.supervision = supervision.value;
}

function handleSupervisionChange() {
  settingsStore.settings.supervision = supervision.value;
}
</script>

<style scoped>
.perm-tab { display: flex; flex-direction: column; gap: 20px; }

.preset-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 0;
}
.preset-option {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border: 1.5px solid var(--border);
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
  position: relative;
}
.preset-option:hover {
  border-color: var(--accent);
}
.preset-option.active {
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.06);
}
.preset-option input {
  margin-top: 4px;
  accent-color: var(--accent);
}
.preset-text { flex: 1; }
.preset-name { font-size: 14px; font-weight: 600; color: var(--text-primary); }
.preset-desc { font-size: 12px; color: var(--text-muted); margin-top: 4px; line-height: 1.5; }
.preset-check {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font-size: 12px;
  flex-shrink: 0;
}

.current-hint {
  padding: 12px 16px;
  background: var(--bg-input);
  border-radius: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.6;
}
.current-hint strong { color: var(--text-primary); font-weight: 600; }

.bottomline {
  display: flex;
  gap: 12px;
  padding: 4px 4px;
}
.bottomline-icon { font-size: 16px; line-height: 1.5; flex-shrink: 0; }
.bottomline-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.bottomline-desc { font-size: 12px; color: var(--text-muted); margin-top: 4px; line-height: 1.5; }
</style>
