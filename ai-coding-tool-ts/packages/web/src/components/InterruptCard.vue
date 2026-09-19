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

    <!-- 高危影响说明（§4.8）：dangerous 红 / risky 琥珀，提示不可逆后果 -->
    <div
      v-if="interrupt.impact"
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
      <label v-if="canRemember" class="ic-remember">
        <input v-model="remember" type="checkbox" /> 记住此授权（本次会话）
      </label>
      <input
        v-model="rejectReason"
        class="ic-input"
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
        <input
          v-model="customText"
          class="ic-input"
          :placeholder="interrupt.placeholder || '其他（自由录入）'"
          @keyup.enter="submitCustom"
        />
        <button class="ic-btn ic-option" @click="submitCustom">提交</button>
      </div>
    </div>

    <!-- input：自由录入（§4.6 场景 C），mask 时密码框 -->
    <div v-else-if="interrupt.kind === 'input'" class="ic-body">
      <input
        v-if="interrupt.mask"
        v-model="inputText"
        type="password"
        class="ic-input"
        :placeholder="interrupt.placeholder || '请输入（不回显）'"
        @keyup.enter="submitInput"
      />
      <textarea
        v-else
        v-model="inputText"
        class="ic-textarea"
        :placeholder="interrupt.placeholder || '请输入'"
      ></textarea>
      <button class="ic-btn ic-approve" @click="submitInput">提交</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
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

.ic-impact {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.5;
  padding: 6px 8px;
  border-radius: 5px;
  word-break: break-word;
}
.impact-dangerous {
  color: #fecaca;
  background: rgba(239, 68, 68, 0.18);
  border: 1px solid rgba(239, 68, 68, 0.5);
}
.impact-risky {
  color: #5c3a00;
  background: rgba(251, 191, 36, 0.25);
  border: 1px solid rgba(180, 130, 0, 0.6);
  font-weight: 600;
}
.impact-safe {
  color: var(--text-secondary);
  background: rgba(34, 197, 94, 0.12);
  border: 1px solid rgba(34, 197, 94, 0.3);
}

/* 对比度修复（2026-09-13 用户反馈「橘黄底看不清命令」+ 2026-09-16 用户反馈深色主题黄框仍看不清）。
   三档 impact 统一改为「深字 + 不透明琥珀/红底」：深色主题下不再用浅字(#fde68a/#fecaca)叠半透明底，
   而是深棕字(#5c3a00/#7a4a03)叠 25%~30% 琥珀底，浅色主题再用更深一档，两主题均清晰可读。 */
:global([data-theme="light"]) .impact-risky {
  color: #7a4a03;
  background: rgba(251, 191, 36, 0.3);
  border-color: rgba(180, 83, 9, 0.5);
}
:global([data-theme="light"]) .impact-dangerous {
  color: #b91c1c;
  background: rgba(239, 68, 68, 0.12);
  border-color: rgba(220, 38, 38, 0.45);
}
:global([data-theme="light"]) .impact-safe {
  color: #15803d;
  background: rgba(34, 197, 94, 0.12);
  border-color: rgba(22, 163, 74, 0.4);
}

.ic-remember {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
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

.ic-input,
.ic-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  font-size: 11px;
  font-family: inherit;
  color: var(--text-primary);
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 5px;
  resize: vertical;
}

.ic-textarea {
  min-height: 56px;
}

.ic-input:focus,
.ic-textarea:focus {
  outline: none;
  border-color: var(--accent);
}
</style>
