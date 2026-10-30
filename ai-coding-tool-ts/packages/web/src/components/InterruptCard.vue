<template>
  <div class="interrupt-card" :class="`kind-${interrupt.kind}`">
    <div class="ic-head">
      <span class="ic-kind-badge">{{ kindLabel }}</span>
      <span class="ic-title">{{ interrupt.title }}</span>
      <span
        v-if="interrupt.riskLevel"
        class="ic-risk"
        :class="`risk-${interrupt.riskLevel}`"
      >{{ riskLabel }}</span>
    </div>

    <div v-if="interrupt.message" class="ic-message">{{ interrupt.message }}</div>

    <!-- #61：把「具体要执行什么」显式展示出来（此前命令只塞进 impact 且被截断到 60 字，
         用户「知道要删除却看不到删除命令是什么」）。命令/路径用等宽字体 + 独立底色突出显示。 -->
    <!-- ① 工具级：有具体工具名 + 命令/入参 -->
    <div v-if="showCommandBlock" class="ic-cmd">
      <div class="ic-cmd-label">
        <span class="ic-cmd-tag">将执行</span>
        <code v-if="interrupt.toolName" class="ic-cmd-tool">{{ interrupt.toolName }}</code>
      </div>
      <pre v-if="commandText" class="ic-cmd-code">{{ commandText }}</pre>
      <pre v-else class="ic-cmd-code">{{ paramsText }}</pre>
    </div>
    <!-- ② 步骤级：无具体工具命令，结构化展示「这一步要做什么 / 预期产出 / 危险等级」 -->
    <div v-else-if="showStepBlock" class="ic-cmd">
      <div class="ic-cmd-label">
        <span class="ic-cmd-tag">将执行</span>
        <span class="ic-cmd-tool">计划步骤{{ interrupt.stepPreview?.index ? ` ${interrupt.stepPreview.index}` : "" }}</span>
      </div>
      <div class="ic-step-body">
        <div class="ic-step-row">
          <span class="ic-step-key">动作</span>
          <span class="ic-step-val">{{ interrupt.stepPreview?.description }}</span>
        </div>
        <!-- #137：预期产出与动作同文时不再重复展示（规划器/映射层历史缺陷曾导致两者恒同文） -->
    <div v-if="interrupt.stepPreview?.expectedOutcome && interrupt.stepPreview.expectedOutcome !== interrupt.stepPreview.description" class="ic-step-row">
          <span class="ic-step-key">预期产出</span>
          <span class="ic-step-val">{{ interrupt.stepPreview?.expectedOutcome }}</span>
        </div>
          <!-- #137：授权范围说明——纯文档/规划类步骤也走确认是「每步确认」档位的既有行为，提示可切换档位 -->
          <div class="ic-step-hint">授权范围说明：当前为「每步确认」档位，所有计划步骤都会请求确认；
            可在 设置 → Agent → 权限预设 切换为「仅高风险需确认」，纯规划/文档类步骤将自动执行。</div>
      </div>
    </div>

    <!-- 高危影响说明（§4.8）：dangerous 红 / risky 琥珀，提示不可逆后果。
         #61 步骤级授权已在上方结构化「将执行」块展示动作/产出，此处不再重复渲染长句影响说明（避免低对比度长条）。 -->
    <div
      v-if="interrupt.impact && !showStepBlock"
      class="ic-impact"
      :class="`impact-${interrupt.riskLevel || 'risky'}`"
    >{{ interrupt.impact }}</div>

    <!-- confirm：授权 / 拒绝（§4.6 场景 A） -->
    <div v-if="interrupt.kind === 'confirm'" class="ic-body">
      <div class="ic-actions">
        <button class="ic-btn ic-approve" @click="approve">授权执行</button>
        <button class="ic-btn ic-reject" @click="reject">拒绝</button>
      </div>
      <!-- 信任渐进（§4.8.2）：是否可「记住」由 core 按权限档位裁决（allowRemember），
           硬底线 / 保守 / 严格 / 强监督场景不显示，避免出现勾了却不生效的假开关 -->
      <el-checkbox v-if="canRemember" v-model="remember" class="ic-remember" size="small">
        记住此授权（本次会话）
      </el-checkbox>
      <el-input
        v-model="rejectReason"
        class="ic-input"
        size="small"
        placeholder="拒绝原因（可选）"
        @keyup.enter="reject"
      />
    </div>

    <!-- choice：选项按钮（§4.6 场景 B），allowCustom 时附自由录入（场景 C） -->
    <div v-else-if="interrupt.kind === 'choice'" class="ic-body">
      <div class="ic-options">
        <button
          v-for="opt in interrupt.options"
          :key="opt.id"
          class="ic-btn ic-option"
          @click="choose(opt.id)"
        >{{ opt.label }}</button>
      </div>
      <div v-if="interrupt.allowCustom" class="ic-custom">
        <el-input
          v-model="customText"
          class="ic-input"
          size="small"
          :placeholder="interrupt.placeholder || '其他（自由录入）'"
          @keyup.enter="submitCustom"
        />
        <button class="ic-btn ic-option" @click="submitCustom">提交</button>
      </div>
    </div>

    <!-- input：自由录入（§4.6 场景 C），mask 时密码框 -->
    <div v-else-if="interrupt.kind === 'input'" class="ic-body">
      <el-input
        v-if="interrupt.mask"
        v-model="inputText"
        type="password"
        class="ic-input"
        size="small"
        :placeholder="interrupt.placeholder || '请输入（不回显）'"
        @keyup.enter="submitInput"
      />
      <el-input
        v-else
        v-model="inputText"
        type="textarea"
        :rows="3"
        class="ic-textarea"
        :placeholder="interrupt.placeholder || '请输入'"
      />
      <button class="ic-btn ic-approve" @click="submitInput">提交</button>
    </div>
    <!-- batch：多题向导（F1+F2+F3），1/N 翻页 -->
    <div v-else-if="interrupt.kind === 'batch'" class="ic-body ic-batch">
      <div class="ic-wizard">
        <div class="ic-progress">{{ index + 1 }} / {{ total }}</div>
        <div class="ic-q">{{ current?.question }}</div>
        <span v-if="current?.supplement" class="ic-badge-sup">补充信息（可选）</span>
      </div>
      <div v-if="current?.kind === 'choice'" class="ic-options">
        <button
          v-for="opt in current.options"
          :key="opt.id"
          class="ic-btn ic-option"
          :class="{ active: draft[currentQid] && draft[currentQid].optionId === opt.id }"
          @click="chooseOpt(opt.id)"
        >{{ opt.label }}</button>
      </div>
      <div v-if="current?.allowCustom || current?.kind === 'input'" class="ic-custom">
        <el-input
          v-if="current?.kind === 'input'"
          v-model="customText"
          type="textarea"
          :rows="3"
          class="ic-textarea"
          :placeholder="current?.placeholder || (current?.supplement ? '可补充任何背景 / 偏好 / 约束，留空也可提交' : '请输入')"
        />
        <el-input
          v-else
          v-model="customText"
          class="ic-input"
          size="small"
          :placeholder="current?.placeholder || '其他（自由录入）'"
          @keyup.enter="submitCustomForCurrent"
        />
        <span class="ic-count">{{ customText.length }} / 500</span>
        <button v-if="current?.kind !== 'input'" class="ic-btn ic-option" @click="submitCustomForCurrent">用此填写</button>
      </div>
      <div v-if="warn" class="ic-warn">{{ warn }}</div>
      <div class="ic-actions wizard-nav">
        <button class="ic-btn" :disabled="index === 0" @click="prev">上一步</button>
        <button v-if="index < total - 1" class="ic-btn ic-approve" @click="next">下一步</button>
        <button v-else class="ic-btn ic-approve" @click="submitBatch">提交</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useAgent } from "../composables/useAgent";
import type { InterruptView } from "../types/task";

/**
 * InterruptCard —— 统一的中断交互卡片（§4.6 / §4.4）。
 * 按 kind 渲染三类 HITL 场景：
 *  - confirm：授权/拒绝（场景 A），附可选拒绝原因；
 *  - choice：选项按钮（场景 B），allowCustom 时附文本框覆盖场景 C；
 *  - input：自由录入（场景 C），mask 时以密码框呈现（不回显明文）。
 * 用户操作经 useAgent.submitInterrupt 回传后端，触发 core 记忆回流（§4.6.2）。
 */
const props = defineProps<{ interrupt: InterruptView }>();

const { submitInterrupt } = useAgent();

const rejectReason = ref("");
const customText = ref("");
const inputText = ref("");
const remember = ref(false);

const kindLabel = computed(() => {
  switch (props.interrupt.kind) {
    case "confirm": return "授权确认";
    case "choice": return "请选择";
    case "input": return "需要输入";
    default: return "待处理";
  }
});

/**
 * 是否渲染「记住此授权」勾选框。
 * 优先用 core 下发的 allowRemember；旧后端未下发时按"非危险级即可记住"兜底（向后兼容）。
 */
const canRemember = computed(() => {
  if (props.interrupt.allowRemember !== undefined) return props.interrupt.allowRemember;
  return props.interrupt.riskLevel !== "dangerous";
});

const riskLabel = computed(() => {
  switch (props.interrupt.riskLevel) {
    case "dangerous": return "高风险";
    case "risky": return "有风险";
    case "safe": return "安全";
    default: return "";
  }
});

/** #61：是否为「工具授权确认」——只有 confirm 且带工具名时才展示「将执行」命令块 */
const showCommandBlock = computed(
  () => props.interrupt.kind === "confirm" && !!props.interrupt.toolName,
);

/** #61 步骤级授权：无工具名但带步骤信息时，展示结构化的「将执行」步骤块 */
const showStepBlock = computed(
  () =>
    props.interrupt.kind === "confirm" &&
    !props.interrupt.toolName &&
    !!props.interrupt.stepPreview?.description,
);

/** #61：优先展示关键命令摘要（bash 的 command / 文件工具的 path） */
const commandText = computed(() => (props.interrupt.commandPreview || "").trim());

/** #61：无关键命令摘要时，回退展示完整入参 JSON（截断到 2000 字，避免超长） */
const paramsText = computed(() => {
  const p = props.interrupt.params;
  if (!p || Object.keys(p).length === 0) return "";
  try {
    const s = JSON.stringify(p, null, 2);
    return s.length > 2000 ? s.slice(0, 2000) + "\n…（已截断）" : s;
  } catch {
    return "";
  }
});

function approve() {
  submitInterrupt({ kind: "confirm", approved: true, remember: remember.value });
}

function reject() {
  submitInterrupt({ kind: "confirm", approved: false, reason: rejectReason.value || undefined });
}

function choose(optionId: string) {
  submitInterrupt({ kind: "choice", optionId });
}

function submitCustom() {
  const t = customText.value.trim();
  if (!t) return;
  // 自由录入等同场景 C，以 input 形式回流（§4.6.2 renderResponse）
  submitInterrupt({ kind: "input", text: t });
}

function submitInput() {
  const t = inputText.value;
  if (props.interrupt.mask) {
    if (!t) return;
    submitInterrupt({ kind: "input", text: t });
  } else {
    const trimmed = t.trim();
    if (!trimmed) return;
    submitInterrupt({ kind: "input", text: trimmed });
  }
}
  // --- #47 批量问卷向导（F1+F2+F3） ---
  const index = ref(0);
  const draft = ref<Record<string, { optionId?: string; text?: string }>>({});
  const warn = ref("");
  const current = computed(() => (props.interrupt.questions ? props.interrupt.questions[index.value] : undefined));
  const total = computed(() => props.interrupt.total ?? (props.interrupt.questions?.length || 1));
  const currentQid = computed(() => current.value?.qid || "");

  watch(
    () => props.interrupt,
    () => {
      index.value = 0;
      draft.value = {};
      customText.value = "";
      warn.value = "";
    },
    { immediate: true },
  );

  function syncCustomFromDraft() {
    const d = draft.value[currentQid.value];
    customText.value = d?.text || "";
  }
  function saveCurrentToDraft() {
    if (!currentQid.value) return;
    draft.value[currentQid.value] = { optionId: undefined, text: customText.value };
  }
  function chooseOpt(optionId: string) {
    if (!currentQid.value) return;
    draft.value[currentQid.value] = { optionId, text: undefined };
    warn.value = "";
  }
  function submitCustomForCurrent() {
    if (!currentQid.value) return;
    draft.value[currentQid.value] = { optionId: undefined, text: customText.value };
    warn.value = "";
  }
  function prev() {
    if (index.value === 0) return;
    saveCurrentToDraft();
    index.value -= 1;
    syncCustomFromDraft();
    warn.value = "";
  }
  function next() {
    if (index.value >= total.value - 1) return;
    saveCurrentToDraft();
    index.value += 1;
    syncCustomFromDraft();
    warn.value = "";
  }
  function submitBatch() {
    const qs = props.interrupt.questions || [];
    for (const q of qs) {
      if (q.supplement) continue;
      const d = draft.value[q.qid];
      if (!d || (!d.optionId && !d.text)) {
        warn.value = `请先回答第 ${qs.indexOf(q) + 1} 题（${q.question}）`;
        return;
      }
    }
    warn.value = "";
    const answers = qs.map((q) => {
      const d = draft.value[q.qid] || {};
      return { qid: q.qid, kind: q.kind, optionId: d.optionId, text: d.text };
    });
    submitInterrupt({ kind: "batch", answers } as unknown as InterruptResponse);
  }
</script>

<style scoped>
.interrupt-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.03);
  padding: 10px 12px;
  margin: 6px 0;
}

.kind-confirm {
  border-color: rgba(251, 191, 36, 0.4);
  background: rgba(251, 191, 36, 0.06);
}

.kind-choice {
  border-color: rgba(99, 102, 241, 0.4);
  background: rgba(99, 102, 241, 0.06);
}

.kind-input {
  border-color: rgba(59, 130, 246, 0.4);
  background: rgba(59, 130, 246, 0.06);
}

.ic-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ic-kind-badge {
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  background: var(--accent);
  padding: 2px 6px;
  border-radius: 3px;
  flex-shrink: 0;
}

.ic-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  word-break: break-word;
  /* #61：标题独占一行（跟在徽标/风险标签之后换行），长标题不再与徽标挤在一行错位 */
  flex: 1 1 100%;
  min-width: 0;
  line-height: 1.55;
}

.ic-risk {
  margin-left: auto;
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 3px;
}

.risk-safe { color: #16a34a; background: rgba(34, 197, 94, 0.15); }
.risk-risky { color: #b45309; background: rgba(251, 191, 36, 0.15); }
.risk-dangerous { color: #dc2626; background: rgba(239, 68, 68, 0.15); }

.ic-message {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-secondary);
  word-break: break-word;
}

/* #61：将执行的命令/路径块——等宽字体 + 独立底色 + 可横向滚动，保证长命令完整可读 */
.ic-cmd {
  margin-top: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-input);
  overflow: hidden;
}
.ic-cmd-label {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 9px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary, rgba(0, 0, 0, 0.04));
}
.ic-cmd-tag {
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  background: var(--accent);
  padding: 1px 6px;
  border-radius: 3px;
  flex-shrink: 0;
}
.ic-cmd-tool {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--text-secondary);
}
.ic-cmd-code {
  margin: 0;
  padding: 8px 10px;
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 220px;
  overflow: auto;
}

/* 对比度修复（2026-09-13 用户反馈「橘黄底看不清命令」+ 2026-09-16 用户反馈深色主题黄框仍看不清）。
   2026-09-29（#61）再修：dangerous 深色主题原用浅粉字 #fecaca 叠 18% 半透明红底 → 长句呈「淡红色条纹条」
   几乎不可读。改为「实心不透明底 + 高对比字」：dangerous 用深红底白字，risky 用琥珀底深棕字。 */
.ic-impact {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.55;
  padding: 6px 10px;
  border-radius: 5px;
  word-break: break-word;
  /* #180：impact 是多行文本（如路径授权卡的「目标路径 / 当前工作目录」两行），
     缺省 white-space:normal 会把换行吞成一行，长路径挤在一起几乎读不出来 */
  white-space: pre-wrap;
}
.impact-dangerous {
  color: #fff;
  background: #b91c1c;
  border: 1px solid #7f1d1d;
  font-weight: 600;
}
.impact-risky {
  color: #4a2e00;
  background: #f6c453;
  border: 1px solid #c98a1b;
  font-weight: 600;
}
.impact-safe {
  color: #14532d;
  background: rgba(34, 197, 94, 0.18);
  border: 1px solid rgba(22, 163, 74, 0.4);
}

:global([data-theme="dark"]) .impact-risky {
  color: #2b1a00;
  background: #e0af68;
  border-color: #b8883f;
}
:global([data-theme="dark"]) .impact-dangerous {
  color: #fff;
  background: #c0392b;
  border-color: #8f2a20;
}
:global([data-theme="dark"]) .impact-safe {
  color: #d7f7c8;
  background: rgba(34, 197, 94, 0.15);
  border-color: rgba(34, 197, 94, 0.35);
}

:global([data-theme="light"]) .impact-risky {
  color: #4a2e00;
  background: #fbd38d;
  border-color: #d69e2e;
}
:global([data-theme="light"]) .impact-dangerous {
  color: #fff;
  background: #dc2626;
  border-color: #b91c1c;
}
:global([data-theme="light"]) .impact-safe {
  color: #14532d;
  background: rgba(34, 197, 94, 0.15);
  border-color: rgba(22, 163, 74, 0.4);
}

/* #61 步骤级「将执行」块：动作 / 预期产出 的键值行 */
.ic-step-body {
  padding: 6px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.ic-step-row {
  display: flex;
  gap: 8px;
  font-size: 11.5px;
  line-height: 1.55;
}
.ic-step-key {
  flex-shrink: 0;
  width: 56px;
  color: var(--text-muted);
}
.ic-step-val {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  word-break: break-word;
  white-space: pre-wrap;
}

/* #54：checkbox/input/textarea 已换 element-plus 组件，覆盖内部样式匹配卡片紧凑风格 */
.ic-remember {
  height: auto;
  font-size: 11px;
  color: var(--text-secondary);
}
.ic-remember :deep(.el-checkbox__label) {
  font-size: 11px;
  color: var(--text-secondary);
  padding-left: 6px;
}

.ic-body {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ic-actions {
  display: flex;
  gap: 8px;
}

.ic-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ic-custom {
  display: flex;
  gap: 6px;
}

.ic-btn {
  padding: 5px 12px;
  font-size: 11px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-primary);
  color: var(--text-primary);
  cursor: pointer;
}

.ic-btn:hover {
  border-color: var(--accent);
}

.ic-approve {
  background: #3b82f6;
  border-color: #3b82f6;
  color: #fff;
}

.ic-approve:hover {
  background: #2563eb;
}

.ic-reject {
  background: rgba(239, 68, 68, 0.12);
  border-color: rgba(239, 68, 68, 0.3);
  color: var(--danger);
}

.ic-option {
  background: rgba(99, 102, 241, 0.12);
  border-color: rgba(99, 102, 241, 0.3);
  color: var(--accent);
}

.ic-input {
  width: 100%;
}
.ic-input :deep(.el-input__wrapper) {
  background: var(--bg-primary);
  border-radius: 5px;
  box-shadow: 0 0 0 1px var(--border) inset;
  padding: 2px 8px;
}
.ic-input :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px var(--accent) inset;
}
.ic-input :deep(.el-input__inner) {
  font-size: 11px;
  color: var(--text-primary);
  height: 22px;
  line-height: 22px;
}
.ic-textarea {
  width: 100%;
}
.ic-textarea :deep(.el-textarea__inner) {
  min-height: 56px;
  padding: 6px 8px;
  font-size: 11px;
  font-family: inherit;
  color: var(--text-primary);
  background: var(--bg-primary);
  border-radius: 5px;
  resize: vertical;
  box-shadow: 0 0 0 1px var(--border) inset;
}
.ic-textarea :deep(.el-textarea__inner:focus) {
  box-shadow: 0 0 0 1px var(--accent) inset;
}
/* 批量问卷向导（F1+F2+F3） */
.kind-batch { border-color: rgba(64, 158, 255, 0.4); background: rgba(64, 158, 255, 0.06); }
.ic-wizard { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ic-progress {
  font-size: 11px; font-weight: 700; color: #fff;
  background: var(--accent); padding: 2px 7px; border-radius: 999px;
}
.ic-q { font-size: 12px; font-weight: 600; color: var(--text-primary); flex: 1; min-width: 0; }
.ic-badge-sup {
  font-size: 10px; padding: 1px 6px; border-radius: 3px;
  background: rgba(230, 162, 60, 0.18); color: #e6a23c;
}
.ic-count { font-size: 10px; color: var(--text-muted); font-family: var(--font-mono, monospace); }
.ic-warn { font-size: 11px; color: #f56c6c; }
.ic-option.active { background: var(--accent); border-color: var(--accent); color: #fff; }
.wizard-nav { flex-direction: row; justify-content: flex-end; }

/* #137：授权范围说明 */
.ic-step-hint {
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-muted);
  padding: 2px 0 0;
}
</style>
