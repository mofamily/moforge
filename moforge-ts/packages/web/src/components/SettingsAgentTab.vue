<template>
  <div class="agent-tab">
    <SettingCard title="Agent 配置" desc="控制对话轮数与工具调用超时，影响 Agent 单轮循环的行为" mode="save">
      <SettingRow title="最大对话轮数" desc="Agent 单次任务最多调用模型的轮数。填 0 = 不限制（仍有连续失败熔断与「停止任务」兜底）">
        <div class="inline-control">
          <input
            type="number"
            class="modern-input"
            :value="settingsStore.draft.maxTurns"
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
          :value="settingsStore.draft.summaryMaxTokens"
          @input="(e) => handleSummaryMaxTokensChange((e.target as HTMLInputElement).value)"
          min="1024"
          max="32768"
          step="1024"
        />
      </SettingRow>

      <SettingRow title="请求体轨迹上限（字符）" desc="调用模型详情里「请求体」完整保存多少字符。默认 2MB（2097152），正常 AI 请求约 1MB 足够；调大后执行流详情可看完整 JSON。保存后下一条消息生效">
        <input type="number" class="modern-input"
          :value="settingsStore.draft.traceBodyPreviewMaxChars"
          @input="(e) => handleTraceBodyPreviewChange((e.target as HTMLInputElement).value)"
          min="1024" step="1024" />
      </SettingRow>

      <SettingRow title="会话内切换模型" desc="Agent 正在执行时切换模型的生效时机。跨窗口大小的模型若实时切换，历史上下文可能已按旧窗口裁剪，导致占用显示跳变">
        <el-select
          :model-value="settingsStore.draft.modelSwitchPolicy || 'next'"
          class="modern-input"
          @update:model-value="(v: string) => settingsStore.draft.modelSwitchPolicy = v as any"
        >
          <el-option label="下一条消息生效（推荐）" value="next" />
          <el-option label="实时切换（下一次 LLM 调用）" value="realtime" />
          <el-option label="运行中禁止切换" value="disabled" />
        </el-select>
      </SettingRow>

      <SettingRow title="工具超时（秒）" desc="单个工具调用最长等待时长，超时将中断并允许你重试或回滚">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.draft.toolTimeout"
          @input="(e) => handleToolTimeoutChange((e.target as HTMLInputElement).value)"
          min="30"
          max="600"
        />
      </SettingRow>

      <SettingRow title="上下文窗口（token）" desc="上下文预算上限（token）。超出 85% 自动裁剪历史、90% 压缩为摘要；值越大保留对话越长、消耗越高。注意：低于 32768 会触发误配置回落且裁剪过激，易把工具调用与结果拆散，导致 Kimi / DeepSeek 等严格模型返回 400 工具消息错误；建议保持在 32768 及以上。">
        <input
          type="number"
          class="modern-input"
          :value="settingsStore.draft.maxContextTokens"
          @input="(e) => handleMaxContextTokensChange((e.target as HTMLInputElement).value)"
          min="2048"
          max="128000"
          step="1024"
        />
      </SettingRow>
    </SettingCard>
    <SettingCard title="历史加载" desc="长会话/长轨迹只渲染最近 N 条，超出部分点「加载更多」按需取，避免一次渲染全量卡死前端" mode="instant">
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
    <SettingCard title="系统通知" desc="任务完成/失败时记入通知中心（状态栏铃铛），并按下方开关弹出系统通知——离开页面也能第一时间知道结果" mode="instant">
      <SettingRow title="启用通知" desc="总开关：控制是否弹出系统通知。任务终态始终记入通知历史（状态栏铃铛），关闭此处仅不再弹窗">
        <el-switch
          :model-value="settingsStore.settings.notificationsEnabled"
          @change="handleNotifyEnabled"
        />
      </SettingRow>
      <SettingRow title="成功时弹窗" desc="任务成功完成时弹出系统通知（历史记录始终保留，不受此开关影响）">
        <el-switch
          :model-value="settingsStore.settings.notifyOnSuccess"
          :disabled="!settingsStore.settings.notificationsEnabled"
          @change="(v) => updateNotify('notifyOnSuccess', v)"
        />
      </SettingRow>
      <SettingRow title="失败/取消时弹窗" desc="任务失败、被取消或连接中断时弹出系统通知">
        <el-switch
          :model-value="settingsStore.settings.notifyOnFailure"
          :disabled="!settingsStore.settings.notificationsEnabled"
          @change="(v) => updateNotify('notifyOnFailure', v)"
        />
      </SettingRow>
      <SettingRow title="仅后台时弹窗" desc="开启后只有页面失焦（切到别的标签页/应用，桌面端最小化或失焦）才弹窗；正看着页面则不打扰">
        <el-switch
          :model-value="settingsStore.settings.notifyOnlyWhenBackground"
          :disabled="!settingsStore.settings.notificationsEnabled"
          @change="(v) => updateNotify('notifyOnlyWhenBackground', v)"
        />
      </SettingRow>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElMessage } from "element-plus";
import { useSettingsStore } from "../stores/settings";
import { useNotificationsStore } from "../stores/notifications";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";

const settingsStore = useSettingsStore();
const notificationsStore = useNotificationsStore();

/** #187：0 = 不限制，输入框右侧显式标注，避免用户以为填 0 是「不执行」。
 *  #221：读草稿层——输入框绑定 draft，提示需跟随用户正在编辑的值（保存前即时反馈）。 */
const isUnlimitedTurns = computed(() => settingsStore.draft.maxTurns === 0);

// #221：Agent 行为参数为「保存后生效」——只写草稿层 draft，点面板「保存」才合并落盘。
function handleMaxTurnsChange(v: string) {
  const n = parseInt(v);
  // #187：0 = 不限制，是合法值；只有非法输入才回落 30（旧实现 `|| 30` 会把 0 吞掉）
  settingsStore.draft.maxTurns = Number.isFinite(n) && n >= 0 ? n : 30;
}
function handleSummaryMaxTokensChange(v: string) {
  const n = parseInt(v);
  settingsStore.draft.summaryMaxTokens = Number.isFinite(n) && n >= 1024 ? n : 8192;

// #1210：请求体轨迹上限（字符），最小 1024，默认 2MB
function handleTraceBodyPreviewChange(v: string) {
  const n = Number(v);
  settingsStore.draft.traceBodyPreviewMaxChars =
    Number.isFinite(n) && n >= 1024 ? Math.floor(n) : 2097152;
}
}
function handleToolTimeoutChange(v: string) {
  settingsStore.draft.toolTimeout = parseInt(v) || 120;
}
function handleMaxContextTokensChange(v: string) {
  const n = parseInt(v);
  settingsStore.draft.maxContextTokens = Number.isFinite(n) && n >= 2048 ? n : 8192;
}

// #221：历史加载为「即时生效」——改完立即落盘（与通知开关一致），刷新后不丢。
function updateLimit(key: "historyMessageLimit" | "historyTraceLimit" | "historySessionLimit", v: string) {
  const n = parseInt(v);
  if (Number.isFinite(n) && n > 0) {
    settingsStore.updateSettings({ [key]: n });
    void settingsStore.saveToServer();
  }
}

/** #220：启用通知总开关——开启时在用户手势内请求浏览器授权（桌面端直接视为已授权）。 */
async function handleNotifyEnabled(v: boolean | string | number) {
  const enabled = Boolean(v);
  settingsStore.updateSettings({ notificationsEnabled: enabled });
  void settingsStore.saveToServer();
  if (!enabled) return;
  const perm = await notificationsStore.requestWebPermission();
  if (perm === "denied") {
    ElMessage.warning("浏览器已拒绝通知权限，请在地址栏站点设置中允许通知，否则只会记录历史、不弹窗");
  } else if (perm === "unsupported") {
    ElMessage.warning("当前环境不支持系统通知弹窗，通知仍会记入铃铛历史");
  }
}

/** #220：成功/失败/仅后台三个弹窗子开关（记录不受其影响，仅门控 OS 弹窗）。 */
function updateNotify(key: "notifyOnSuccess" | "notifyOnFailure" | "notifyOnlyWhenBackground", v: boolean | string | number) {
  settingsStore.updateSettings({ [key]: Boolean(v) });
  void settingsStore.saveToServer();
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
