<template>
  <div class="autonomy-tab">
    <SettingCard title="自主运行" desc="墨坊按固定节奏自主醒来（心跳）：核查你留下的目标、做小的只读核查动作、必要时通知你。默认关闭；启用后可随时急停，重启后保持关闭状态。" mode="instant">
      <SettingRow title="启用自主运行" desc="开启后墨坊开始心跳循环（默认 20 分钟一次，连续无价值会自动拉长间隔以省资源）；关闭即急停并持久化，重启后保持关闭">
        <div class="autonomy-switch-row">
          <el-switch :model-value="status.enabled" :loading="switching" @change="toggleEnabled" />
          <span class="autonomy-state" :class="{ on: status.enabled }">
            {{ status.enabled ? `运行中 · 下次心跳 ${nextWakeText}` : '已关闭' }}
          </span>
        </div>
      </SettingRow>
      <SettingRow title="手动触发一轮" desc="不等下次心跳，立即执行一轮自主核查（用于验证目标跟进是否生效）">
        <el-button size="small" :loading="triggering" :disabled="!status.enabled" @click="triggerOnce">立即心跳</el-button>
      </SettingRow>
    </SettingCard>

    <SettingCard title="目标（goals）" desc="你写下目标，墨坊在每轮心跳里核查进展、追加记录、按需推迟下次检查，达成后自动收口。目标不依赖会话——关掉页面也在被跟进。" mode="instant">
      <div class="goal-create">
        <el-input
          v-model="newStatement"
          type="textarea"
          :rows="2"
          maxlength="500"
          show-word-limit
          placeholder="例如：每天检查构建日志，发现连续失败就通知我"
        />
        <div class="goal-create-row">
          <el-input v-model="newCriteria" class="goal-criteria" placeholder="完成标准（可选）——例如：连续 3 天无失败" maxlength="2000" />
          <el-select v-model="newNextCheck" class="goal-next" placeholder="首次检查" size="default">
            <el-option label="按默认节奏" :value="0" />
            <el-option label="1 小时后" :value="60" />
            <el-option label="6 小时后" :value="360" />
            <el-option label="明天（24 小时后）" :value="1440" />
          </el-select>
          <el-button type="primary" size="default" :loading="creating" :disabled="!newStatement.trim()" @click="createGoal">添加目标</el-button>
        </div>
        <p v-if="goalHint" class="goal-hint" :class="{ warn: goalHintWarn }">{{ goalHint }}</p>
      </div>

      <div v-if="goals.length === 0" class="goal-empty">还没有目标——写下第一个，墨坊会在心跳时自动跟进。</div>
      <div v-else class="goal-list">
        <div v-for="g in goals" :key="g.id" class="goal-item" :class="`status-${g.status}`">
          <div class="goal-main">
            <div class="goal-statement">
              <span class="goal-status-tag" :data-status="g.status">{{ statusLabel(g.status) }}</span>
              <span>{{ g.statement }}</span>
            </div>
            <p v-if="g.successCriteria" class="goal-criteria-text">完成标准：{{ g.successCriteria }}</p>
            <p v-if="lastProgress(g)" class="goal-progress">{{ lastProgress(g) }}</p>
            <p v-if="g.status === 'active' && g.nextCheckAt" class="goal-next-at">下次检查：{{ formatTime(g.nextCheckAt) }}</p>
          </div>
          <div class="goal-actions">
            <el-button v-if="g.status === 'active' || g.status === 'paused'" size="small" link type="success" @click="setGoalStatus(g, 'done')">完成</el-button>
            <el-button v-if="g.status === 'active'" size="small" link @click="setGoalStatus(g, 'paused')">暂停</el-button>
            <el-button v-if="g.status === 'paused'" size="small" link type="primary" @click="setGoalStatus(g, 'active')">恢复</el-button>
            <el-button v-if="g.status !== 'failed'" size="small" link type="danger" @click="setGoalStatus(g, 'failed')">放弃</el-button>
          </div>
        </div>
      </div>
    </SettingCard>

    <SettingCard title="最近心跳" desc="自主轮的执行记录：结论（value）+ 一句话备注。沉默轮也如实记录，方便你核对它在做什么。" mode="instant">
      <div v-if="ticks.length === 0" class="goal-empty">还没有心跳记录{{ status.enabled ? '——稍等下一轮或点「立即心跳」' : '——启用后开始记录' }}。</div>
      <div v-else class="tick-list">
        <div v-for="t in ticks" :key="t.id" class="tick-item">
          <span class="tick-time">{{ formatTime(t.finishedAt || t.startedAt) }}</span>
          <span class="tick-verdict" :data-value="t.verdictValue">{{ verdictLabel(t.verdictValue) }}</span>
          <span class="tick-note">{{ shortNote(t.note || t.verdictReason) }}</span>
        </div>
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import SettingCard from "./SettingCard.vue";
import SettingRow from "./SettingRow.vue";
import { getAuthHeaders } from "../api/auth";

/**
 * 自主运行（autonomy，M4）设置页：开关（热启停）+ 目标生命周期管理 + 心跳记录。
 * 后端 /api/autonomy/*（autonomy-service.ts）：默认关闭（NFR-1），启用即热启动调度器。
 */

interface GoalView {
  id: string; statement: string; origin: string; successCriteria: string;
  status: string; nextCheckAt: string | null; progressLog: string;
  createdAt: string; updatedAt: string;
}
interface TickView {
  id: string; startedAt: string; finishedAt: string | null; reason: string;
  verdictValue: string; verdictReason: string; note: string; status: string;
}
interface StatusView {
  dbExists: boolean; enabled: boolean;
  snapshot: { enabled: boolean; running: boolean; nextWake: { atMs: number; reason: string } | null };
}

const status = ref<StatusView>({ dbExists: false, enabled: false, snapshot: { enabled: false, running: false, nextWake: null } });
const goals = ref<GoalView[]>([]);
const ticks = ref<TickView[]>([]);
const switching = ref(false);
const triggering = ref(false);
const creating = ref(false);
const newStatement = ref("");
const newCriteria = ref("");
const newNextCheck = ref(0);
const goalHint = ref("");
const goalHintWarn = ref(false);

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { "content-type": "application/json", ...getAuthHeaders() }, ...init });
  const json = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function statusLabel(s: string): string {
  return s === "active" ? "进行中" : s === "paused" ? "已暂停" : s === "done" ? "已完成" : "已放弃";
}
function verdictLabel(v: string): string {
  return v === "high" ? "有产出" : v === "low" ? "尝试未果" : "沉默";
}
function formatTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("sv-SE").slice(5, 16);
}
function lastProgress(g: GoalView): string {
  const lines = g.progressLog.split("\n").filter((l) => l.trim());
  return lines.length ? lines[lines.length - 1].trim() : "";
}
function shortNote(note: string): string {
  const first = note.split("\n").find((l) => l.trim() && !l.startsWith("usage:"));
  return (first ?? "（沉默）").slice(0, 90);
}
const nextWakeText = ref("");

async function refresh(): Promise<void> {
  try {
    const s = await api<StatusView>("/api/autonomy/status");
    status.value = s;
    const wake = s.snapshot?.nextWake;
    nextWakeText.value = wake ? new Date(wake.atMs).toLocaleTimeString("sv-SE").slice(0, 5) : "—";
    const g = await api<{ goals: GoalView[]; enabled: boolean }>("/api/autonomy/goals");
    goals.value = g.goals;
    if (!g.enabled && g.goals.some((x) => x.status === "active")) {
      goalHint.value = "已有进行中的目标，但自主运行未启用——打开上方开关后墨坊才会开始跟进。";
      goalHintWarn.value = true;
    } else {
      goalHint.value = "";
    }
    const t = await api<{ ticks: TickView[] }>("/api/autonomy/ticks?limit=6");
    ticks.value = t.ticks;
  } catch (e) {
    console.warn("[autonomy] 状态刷新失败", e);
  }
}

async function toggleEnabled(next: boolean | string | number): Promise<void> {
  switching.value = true;
  try {
    const r = await api<{ ok: boolean; enabled: boolean }>("/api/autonomy/enabled", {
      method: "POST",
      body: JSON.stringify({ enabled: next === true }),
    });
    if (!r.enabled) ElMessage.success("自主运行已关闭（重启后保持关闭）");
    else ElMessage.success("自主运行已启用——按节奏开始心跳");
    await refresh();
  } catch (e) {
    ElMessage.error((e as Error).message || "切换失败");
  } finally {
    switching.value = false;
  }
}

async function triggerOnce(): Promise<void> {
  triggering.value = true;
  try {
    const r = await api<{ tick: TickView | null }>("/api/autonomy/trigger", { method: "POST", body: "{}" });
    if (r.tick) ElMessage.success(`心跳完成（${verdictLabel(r.tick.verdictValue)}）`);
    else ElMessage.warning("本轮跳过（无可用模型或未启用）");
    await refresh();
  } catch (e) {
    ElMessage.error((e as Error).message || "触发失败");
  } finally {
    triggering.value = false;
  }
}

async function createGoal(): Promise<void> {
  creating.value = true;
  try {
    const r = await api<{ enabled: boolean }>("/api/autonomy/goals", {
      method: "POST",
      body: JSON.stringify({
        statement: newStatement.value.trim(),
        successCriteria: newCriteria.value.trim(),
        nextCheckMinutes: newNextCheck.value > 0 ? newNextCheck.value : undefined,
      }),
    });
    ElMessage.success(r.enabled ? "目标已添加，心跳会自动跟进" : "目标已保存——启用自主运行后开始跟进");
    newStatement.value = "";
    newCriteria.value = "";
    newNextCheck.value = 0;
    await refresh();
  } catch (e) {
    ElMessage.error((e as Error).message || "创建失败");
  } finally {
    creating.value = false;
  }
}

async function setGoalStatus(g: GoalView, s: string): Promise<void> {
  try {
    await api(`/api/autonomy/goals/${encodeURIComponent(g.id)}`, { method: "PATCH", body: JSON.stringify({ status: s }) });
    await refresh();
  } catch (e) {
    ElMessage.error((e as Error).message || "操作失败");
  }
}

onMounted(() => { void refresh(); });
</script>

<style scoped>
.autonomy-tab { display: flex; flex-direction: column; gap: 16px; }
.autonomy-switch-row { display: flex; align-items: center; gap: 10px; }
.autonomy-state { font-size: 12px; color: var(--el-text-color-secondary); }
.autonomy-state.on { color: var(--el-color-success); }
.goal-create { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
.goal-create-row { display: flex; gap: 8px; }
.goal-criteria { flex: 1; }
.goal-next { width: 150px; }
.goal-hint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
.goal-hint.warn { color: var(--el-color-warning); }
.goal-empty { font-size: 12px; color: var(--el-text-color-secondary); padding: 8px 0; }
.goal-list { display: flex; flex-direction: column; gap: 8px; }
.goal-item { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
.goal-item.status-done, .goal-item.status-failed { opacity: 0.55; }
.goal-main { flex: 1; min-width: 0; }
.goal-statement { font-size: 13px; line-height: 1.6; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.goal-status-tag { font-size: 11px; padding: 1px 8px; border-radius: 10px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); flex: none; }
.goal-status-tag[data-status="active"] { background: var(--el-color-success-light-8); color: var(--el-color-success); }
.goal-status-tag[data-status="paused"] { background: var(--el-color-warning-light-8); color: var(--el-color-warning); }
.goal-criteria-text, .goal-progress, .goal-next-at { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }
.goal-progress { color: var(--el-text-color-regular); }
.goal-actions { flex: none; display: flex; align-items: center; }
.tick-list { display: flex; flex-direction: column; gap: 6px; }
.tick-item { display: flex; align-items: baseline; gap: 10px; font-size: 12px; }
.tick-time { color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; flex: none; }
.tick-verdict { flex: none; }
.tick-verdict[data-value="high"] { color: var(--el-color-success); }
.tick-verdict[data-value="low"] { color: var(--el-color-warning); }
.tick-note { color: var(--el-text-color-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
