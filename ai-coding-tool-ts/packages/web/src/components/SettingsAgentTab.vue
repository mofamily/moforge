<template>
  <div class="agent-tab">
    <SettingCard title="Agent 配置" desc="控制对话轮数与工具调用超时，影响 Agent 单轮循环的行为">
      <SettingRow title="最大对话轮数" desc="Agent 单次任务最多调用模型的轮数。填 0 = 不限制（仍有连续失败熔断与「停止任务」兜底）">
        <div class="inline-control">
          <input
            type="number"
            class="modern-input"
            :value="settingsStore.settings.maxTurns"
            @input="(e) => handleMaxTurnsChange((e.target as HTMLInputElement).value)"
            min="0"
            max="10000"
          />
          <span class="inline-hint" :class="{ 'hint-unlimited': isUnlimitedTurns }">
            {{ isUnlimitedTurns ? '不限制' : '轮' }}
          </span>
        </div>
      </SettingRow>

      <SettingRow title="总结输出上限（token）" desc="轮末总结单次最多生成多少 token；报告很长时调高（过大可能超出模型单次输出上限）">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.settings.summaryMaxTokens"
          @input="(e) => handleSummaryMaxTokensChange((e.target as HTMLInputElement).value)"
          min="1024"
          max="32768"
          step="1024"
        />
      </SettingRow>

      <SettingRow title="工具超时（秒）" desc="单个工具调用最长等待时长，超时将中断并允许你重试或回滚">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.settings.toolTimeout"
          @input="(e) => handleToolTimeoutChange((e.target as HTMLInputElement).value)"
          min="30"
          max="600"
        />
      </SettingRow>

      <SettingRow title="上下文窗口（token）" desc="上下文预算上限（token）。超出 85% 自动裁剪历史、90% 压缩为摘要；值越大保留对话越长、消耗越高。注意：低于 32768 会触发误配置回落且裁剪过激，易把工具调用与结果拆散，导致 Kimi / DeepSeek 等严格模型返回 400 工具消息错误；建议保持在 32768 及以上。">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.settings.maxContextTokens"
          @input="(e) => handleMaxContextTokensChange((e.target as HTMLInputElement).value)"
          min="2048"
          max="128000"
          step="1024"
        />
      </SettingRow>
    </SettingCard>
    <SettingCard title="历史加载" desc="长会话/长轨迹只渲染最近 N 条，超出部分点「加载更多」按需取，避免一次渲染全量卡死前端">
      <SettingRow title="对话消息条数" desc="当前会话对话区一次渲染的最近消息数（默认 20）">
        <input type="number" class="modern-input" :value="settingsStore.settings.historyMessageLimit || 30" @input="(e) => updateLimit('historyMessageLimit', (e.target as HTMLInputElement).value)" min="5" max="500" />
      </SettingRow>
      <SettingRow title="轨迹轮次" desc="Agent 轨迹视图一次渲染的最近轮次（默认 20）">
        <input type="number" class="modern-input" :value="settingsStore.settings.historyTraceLimit || 30" @input="(e) => updateLimit('historyTraceLimit', (e.target as HTMLInputElement).value)" min="5" max="500" />
      </SettingRow>
      <SettingRow title="会话列表数量" desc="侧边栏会话列表显示的最近会话数（默认 50）">
        <input type="number" class="modern-input" :value="settingsStore.settings.historySessionLimit || 30" @input="(e) => updateLimit('historySessionLimit', (e.target as HTMLInputElement).value)" min="10" max="1000" />
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useSettingsStore } from "../stores/settings";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

const settingsStore = useSettingsStore();

/** #187：0 = 不限制，输入框右侧显式标注，避免用户以为填 0 是「不执行」 */
const isUnlimitedTurns = computed(() => settingsStore.settings.maxTurns === 0);

function handleMaxTurnsChange(v: string) {
  const n = parseInt(v);
  // #187：0 = 不限制，是合法值；只有非法输入才回落 30（旧实现 `|| 30` 会把 0 吞掉）
  settingsStore.updateSettings({ maxTurns: Number.isFinite(n) && n >= 0 ? n : 30 });
}
function handleSummaryMaxTokensChange(v: string) {
  const n = parseInt(v);
  settingsStore.updateSettings({ summaryMaxTokens: Number.isFinite(n) && n >= 1024 ? n : 8192 });
}
function handleToolTimeoutChange(v: string) {
  settingsStore.updateSettings({ toolTimeout: parseInt(v) || 120 });
}
function handleMaxContextTokensChange(v: string) {
  const n = parseInt(v);
  settingsStore.updateSettings({ maxContextTokens: (Number.isFinite(n) && n >= 2048 ? n : 8192) });
}

function updateLimit(key: "historyMessageLimit" | "historyTraceLimit" | "historySessionLimit", v: string) {
  const n = parseInt(v);
  if (Number.isFinite(n) && n > 0) settingsStore.updateSettings({ [key]: n });
}

</script>

<style scoped>
.agent-tab { display: flex; flex-direction: column; gap: 20px; }
.modern-input {
  width: 120px;
  height: 36px;
  padding: 0 12px;
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.modern-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(var(--accent-rgb), 0.15);
}
.inline-control {
  display: flex;
  align-items: center;
  gap: 8px;
}
.inline-hint {
  min-width: 40px;
  font-size: 12px;
  color: var(--text-muted);
}
.inline-hint.hint-unlimited {
  color: var(--accent);
  font-weight: 600;
}
</style>
