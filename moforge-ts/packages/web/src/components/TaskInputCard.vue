<template>
  <div class="task-card" :class="{ focused: isFocused, expanded }">
    <!-- #231/P07：附件 / 引用 / 技能的回显 chips（单一数据源 attachedContexts） -->
    <div v-if="attachedContexts.length" class="ctx-chips">
      <span v-for="c in attachedContexts" :key="c.id" class="ctx-chip" :title="c.preview">
        <b>{{ c.kindLabel }}</b> {{ c.label }}
        <button class="ctx-remove" @click="removeContext(c.id)">×</button>
      </span>
    </div>

    <!-- 技能选择面板：从 /api/skills 拉取，选中后把技能指令注入本轮上下文 -->
    <div v-if="skillPanelOpen" class="skill-panel">
      <div class="skill-head">选择技能</div>
      <div v-if="skillLoading" class="skill-hint">加载中…</div>
      <div v-else-if="!skills.length" class="skill-hint">{{ skillHint || "暂无技能。可在 ~/.moforge/skills/ 或项目 .moforge/skills/ 放 .md 文件" }}</div>
      <div v-else class="skill-list">
        <div v-for="sk in skills" :key="sk.id" class="skill-item" @click="pickSkill(sk)">
          <span class="skill-name">{{ sk.name }}</span>
          <span class="skill-desc">{{ sk.description }}</span>
        </div>
      </div>
    </div>

    <!-- 问题10/§4.10：图片上传预览区 -->
    <div v-if="pendingImages.length > 0" class="image-preview-row">
      <div v-for="(img, i) in pendingImages" :key="i" class="image-thumb">
        <img :src="img.dataUrl" alt="预览" />
        <button class="image-remove" @click="removeImage(i)">×</button>
      </div>
    </div>
    <div class="card-editor">
      <!-- 展开/收起输入框：右上角图标，仅在非 1 行态展示 -->
      <button
        v-show="showToolbar"
        class="expand-btn"
        :class="{ active: expanded }"
        :title="expanded ? '收起到 4~5 行' : '展开到对话区的 70% 高度'"
        @click="toggleExpand"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <polyline :points="expanded ? '6 15 12 9 18 15' : '18 15 12 21 6 15'" />
        </svg>
      </button>
      <textarea
        ref="editorRef"
        v-model="content"
        class="card-textarea"
        :placeholder="placeholder"
        :rows="1"
        @focus="onFocus"
        @blur="onBlur($event)"
        @keydown="handleKeydown"
        @input="onInput"
        @paste="onPaste"
      />
      <!-- P2 @文件提及下拉：输入 @ 唤起，选中后把相对路径插入消息，发送时由 useAgent 解析为文件内容 -->
      <div v-if="mentionOpen" class="mention-pop">
        <div v-if="mentionFiles.length" class="mention-list">
          <div
            v-for="(f, i) in mentionFiles"
            :key="f.path"
            class="mention-item"
            :class="{ active: i === mentionIndex }"
            @mousedown.prevent="selectMention(f)"
            @mouseenter="mentionIndex = i"
          >
            <span class="mention-name">{{ f.name }}</span>
            <span class="mention-path">{{ f.rel }}</span>
          </div>
        </div>
        <div v-else class="mention-empty">无匹配文件</div>
      </div>
    </div>
    <!-- 下方配置区（路径/模型/上下文）：仅在聚焦、有内容或展开时展示；默认 1 行态不展示 -->
    <div v-show="showToolbar" class="card-toolbar">
      <!-- 第一行（底部）：左侧功能按钮 + 右侧模型选择/发送 -->
      <div class="toolbar-row toolbar-bottom">
        <div class="toolbar-left">
          <button class="toolbar-btn" title="添加附件（图片/文本/代码文件）" @click="openAttachments">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <button class="toolbar-btn" title="引用工作区文件（@ 提及）" @click="openReference">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
          </button>
          <button class="toolbar-btn" title="调用技能" @click="toggleSkillPanel">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
          </button>
          <!-- 执行模式切换：自动 / 直接 / 计划 -->
          <button
            class="toolbar-btn mode-btn"
            :title="modeTitle"
            @click="toggleMode"
          >
            {{ modeLabel }}
          </button>
          <!-- 思考强度（reasoning_effort）：仅当前模型声明了档位时展示，点击循环切换 -->
          <button
            v-if="effortLevels.length"
            class="toolbar-btn mode-btn"
            :title="effortTitle"
            @click="cycleEffort"
          >
            {{ effortLabel }}
          </button>
          <!-- 问题10/§4.10：图片上传按钮（仅当前模型支持图像输入时展示） -->
          <button v-if="supportsVision" class="toolbar-btn" title="上传图片" @click="triggerImageUpload">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
          </button>
          <input ref="fileInputRef" type="file" accept="image/*" multiple style="display:none" @change="onImageSelect" />
          <input ref="attachInputRef" type="file" multiple style="display:none" @change="onAttachmentSelect" />
        </div>
        <div class="toolbar-right">
          <!-- #282：去掉 v-if="models.length"——两级选择器要始终可见，否则切到尚无缓存的厂商时
               选择器消失、用户无法切回。空模型态由 ModelSelector 内部 placeholder 处理。 -->
          <ModelSelector :model-id="modelId" :models="models" :running="running" @select="(v: string) => emit('update:modelId', v)" />
          <!-- #52：上下文占用从顶栏移到模型选择器右侧——上下文跟随当前会话/模型，放输入区更贴切 -->
          <ContextUsageBar class="tic-ctxbar" />
          <!-- #24 运行中：指定发送（插队队首/必要时打断当前轮）。空闲时不显示（直接发即可）。 -->
          <button
            v-if="running"
            class="toolbar-btn send-now-btn"
            title="指定发送：让 Agent 立即处理这条（插队队首）"
            @click="sendNow"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          </button>
          <!-- 发送键：始终可用（有内容时）。运行中点击 = 加入队列，当前任务完成后自动发送。 -->
          <button
            class="send-btn"
            :class="{ ready: canSend || running, queued: running }"
            :disabled="!canSend"
            :title="running ? '加入队列（当前任务完成后自动发送）' : '发送'"
            @click="send()"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
          </button>
          <!-- #24 运行中：停止键从发送键独立出来，不再抢占发送位 -->
          <button
            v-if="running"
            class="toolbar-btn stop-btn"
            title="停止当前任务"
            @click="$emit('stop')"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
          </button>
        </div>
      </div>
      <!-- 第二行：工作区路径（只读展示）。目录由「会话」绑定或「新任务」时选定；
           无目录时不显示选择入口，避免初始化阶段诱导用户选目录。 -->
      <div v-if="workspacePath" class="toolbar-row toolbar-top">
        <WorkspaceIndicator :path="workspacePath" :clickable="!workspaceReadonly" @click="workspaceReadonly ? undefined : $emit('pickWorkspace')" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from "vue";
import ModelSelector from "./ModelSelector.vue";
import ContextUsageBar from "./ContextUsageBar.vue";
import WorkspaceIndicator from "./WorkspaceIndicator.vue";
import { useProjectStore } from "../stores/project";
import { useSettingsStore } from "../stores/settings";
import { useSessionStore } from "../stores/session";
import { getAuthHeaders } from "../api/auth";
import { ElMessage } from "element-plus";
import { describeModel } from "../config/modelCatalog";
import type { ProjectFile } from "../types/project";

/** 模型选项 */
interface ModelOption { id: string; name: string; }

/**
 * 任务输入卡片 — V2 聊天区的输入区：自动增高文本域 + 工具栏（附件/引用/技能/
 * 模型选择/工作区）+ 发送或停止按钮。Enter 发送、Shift+Enter 换行。
 *
 * props：modelId / models / workspacePath / running / placeholder（均为可选）。
 * emits：send（内容）、stop、attach、reference、skill、pickWorkspace、update:modelId。
 * 通过 defineExpose 暴露 content 与 focus 供父组件访问。
 */
const props = defineProps<{
  modelId?: string;
  models?: ModelOption[];
  workspacePath?: string;
  workspaceReadonly?: boolean;
  running?: boolean;
  placeholder?: string;
}>();

const emit = defineEmits<{
  /** #231/P07：extra = 附件/技能等附加上下文，随 payload 下发但不进用户气泡正文 */
  send: [content: string, images?: { dataUrl: string }[], extra?: string];
  stop: [];
  /** #24 指定发送：让 Agent 立即处理这条（空闲直接发 / 运行中插队队首） */
  sendNow: [content: string, images?: { dataUrl: string }[], extra?: string];
  // #232 审核修正：attach / reference / skill 三个 emit 在 #231/P07 改成组件内自持实现后
  // 已无任何触发点，父组件也不再监听 —— 清理掉这三条死声明。
  pickWorkspace: [];
  "update:modelId": [value: string];
}>();

const content = ref("");
const isFocused = ref(false);
const editorRef = ref<HTMLTextAreaElement>();
const fileInputRef = ref<HTMLInputElement>();

// 当前选中模型是否支持图像输入（多模态）：仅当支持时才展示上传按钮/允许粘贴图片
const supportsVision = computed(() => {
  const id = props.modelId;
  return id ? describeModel(id).vision : false;
});

// 执行模式（auto/direct/plan）：从设置 store 读取并切换时持久化（§设置有效性）
const settingsStore = useSettingsStore();
const mode = computed(() => settingsStore.settings.execution.mode);
const MODE_ORDER = ["auto", "direct", "plan"] as const;
const MODE_LABEL: Record<string, string> = {
  auto: "🤖 自动",
  direct: "⚡ 直接",
  plan: "📋 计划",
};
const MODE_TITLE: Record<string, string> = {
  auto: "当前：自动（由意图分析决定先计划或直接执行，推荐默认）",
  direct: "当前：直接模式（立即执行，适合简单任务）",
  plan: "当前：计划模式（先出多步计划再执行，适合复杂/高风险任务）",
};
const modeLabel = computed(() => MODE_LABEL[mode.value] || MODE_LABEL.auto);
const modeTitle = computed(() => MODE_TITLE[mode.value] || MODE_TITLE.auto);
function toggleMode() {
  const idx = MODE_ORDER.indexOf(mode.value as (typeof MODE_ORDER)[number]);
  const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
  settingsStore.updateSettings({ execution: { ...settingsStore.settings.execution, mode: next } });
  settingsStore.saveToServer();
}

// 思考强度（reasoning_effort）：模型声明了档位才显示；点击循环切换，随设置持久化。
// 下发链路：随每条消息的运行参数带到服务端 → AgentLoopConfig → 请求体 reasoning_effort。
const effortLevels = computed<string[]>(() => settingsStore.activeModelReasoningEfforts || []);
const EFFORT_LABEL: Record<string, string> = {
  none: "思考·关", low: "思考·低", medium: "思考·中", high: "思考·高", xhigh: "思考·超高", max: "思考·最大",
};
const effortLabel = computed(() => {
  const e = settingsStore.settings.reasoningEffort;
  return e ? (EFFORT_LABEL[e] || `思考·${e}`) : "思考·默认";
});
const effortTitle = computed(() => {
  const levels = effortLevels.value;
  const current = settingsStore.settings.reasoningEffort || "（默认，不下发参数）";
  return `思考强度：${current}（可选 ${levels.join(" / ")}，点击切换）`;
});
function cycleEffort() {
  const levels = effortLevels.value;
  if (!levels.length) return;
  const idx = levels.indexOf(settingsStore.settings.reasoningEffort || "");
  const next = levels[(idx + 1) % levels.length];
  settingsStore.setReasoningEffort(next);
  settingsStore.saveToServer();
}

// P2 @文件提及：下拉状态与文件树扁平化
const projectStore = useProjectStore();
const mentionOpen = ref(false);
const mentionQuery = ref("");
const mentionIndex = ref(0);
const mentionAt = ref(-1); // 当前 @ 在文本中的索引（用于替换）
const mentionFiles = computed(() => {
  const all = flattenFiles(projectStore.files);
  const q = mentionQuery.value.toLowerCase();
  const filtered = q
    ? all.filter((f) => f.rel.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
    : all;
  return filtered.slice(0, 8);
});

/** 把嵌套文件树扁平化为 {绝对路径, 文件名, 相对路径} 列表（相对路径用于 @提及 token） */
function flattenFiles(items: ProjectFile[], prefix = ""): { path: string; name: string; rel: string }[] {
  const out: { path: string; name: string; rel: string }[] = [];
  const walk = (list: ProjectFile[], pre: string) => {
    for (const it of list) {
      const rel = pre ? `${pre}/${it.name}` : it.name;
      if (it.type === "file") out.push({ path: it.path, name: it.name, rel });
      if (it.children && it.children.length) walk(it.children, rel);
    }
  };
  walk(items, prefix);
  return out;
}

// 问题10/§4.10：待上传图片列表
const pendingImages = ref<{ dataUrl: string }[]>([]);

/* ==================== #231/P07 附件 / 引用 / 技能 ====================
 * 统一为「附加上下文」：一份 attachedContexts 数组，发送时拼成 extra 文本随 payload 下发，
 * 用户气泡仍只显示输入框原文（与 @ 引用注入同一口径，避免把长文本刷进对话）。
 */
interface AttachedContext {
  id: string;
  kind: "attachment" | "reference" | "skill";
  kindLabel: string;
  label: string;
  text: string;
  preview: string;
}
const attachedContexts = ref<AttachedContext[]>([]);
const attachInputRef = ref<HTMLInputElement>();
const skillPanelOpen = ref(false);
const skillLoading = ref(false);
const skillHint = ref("");
const skills = ref<{ id: string; name: string; description: string; source: string }[]>([]);
let ctxSeq = 0;

function addContext(kind: AttachedContext["kind"], label: string, text: string) {
  const labels = { attachment: "附件", reference: "引用", skill: "技能" };
  attachedContexts.value.push({
    id: `ctx-${Date.now()}-${ctxSeq++}`,
    kind,
    kindLabel: labels[kind],
    label,
    text,
    preview: text.slice(0, 200),
  });
}
function removeContext(id: string) {
  attachedContexts.value = attachedContexts.value.filter((c) => c.id !== id);
}
/** 发送前把已选的附加上下文拼成一段（有上限，避免撑爆上下文窗口） */
/**
 * #232 审核修正：
 *  - 旧实现只对**单块**截断 12000 字符，块数却无上限 → 20 个附件就是 24 万字符（约 6 万 token），
 *    直接顶爆上下文窗口；叠加历史后表现为「Agent 突然失忆 / 答非所问」，用户毫无提示。
 *  - 技能正文被 12000 字符**腰斩**：core 允许单个技能 64KB，截断后模型只拿到半截规则，行为不可预期。
 * 现在：总量预算 40000 字符；技能类单独给 32000 且按**行边界**截断（不把规则切在半句上）。
 */
const EXTRA_TOTAL_LIMIT = 40000;
const EXTRA_BLOCK_LIMIT = 12000;
const SKILL_BLOCK_LIMIT = 32000;

function buildExtra(): string | undefined {
  if (!attachedContexts.value.length) return undefined;
  const blocks: string[] = [];
  let budget = EXTRA_TOTAL_LIMIT;
  let truncated = false;
  for (const c of attachedContexts.value) {
    const limit = c.kind === "skill" ? SKILL_BLOCK_LIMIT : EXTRA_BLOCK_LIMIT;
    let body = c.text;
    if (body.length > limit) {
      body = c.kind === "skill"
        ? body.slice(0, limit).replace(/\n[^\n]*$/, "") + "\n…（技能内容过长已截断）"
        : body.slice(0, limit) + "\n…（内容过长已截断）";
      truncated = true;
    }
    if (body.length > budget) {
      body = body.slice(0, Math.max(0, budget)) + "\n…（附加上下文总量超限已截断）";
      truncated = true;
    }
    budget -= body.length;
    if (body.trim()) blocks.push(`--- ${c.kindLabel}：${c.label} ---\n${body}`);
    if (budget <= 0) break;
  }
  if (truncated) {
    ElMessage.warning("附加上下文过长，已按上限截断；建议只挂载必要内容");
  }
  return blocks.length ? blocks.join("\n\n") : undefined;
}

/** 附件：图片走多模态 pendingImages；文本类读取内容；二进制只记录文件名与提示 */
function openAttachments() { attachInputRef.value?.click(); }
async function onAttachmentSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = input.files ? Array.from(input.files) : [];
  input.value = "";
  for (const file of files) {
    if (file.type.startsWith("image/")) { addImageFile(file); continue; }
    if (file.size > 512 * 1024) {
      addContext("attachment", file.name, `已附带文件 ${file.name}（${Math.round(file.size / 1024)}KB，超过 512KB 未读取正文）。如需内容请让 Agent 用工具读取该工作区文件。`);
      continue;
    }
    try {
      const text = await file.text();
      addContext("attachment", file.name, text || "(空文件)");
    } catch {
      addContext("attachment", file.name, `二进制或非文本文件 ${file.name}（${file.type || "未知类型"}），未读取正文。`);
    }
  }
}

/**
 * 引用：在**末尾**追加一个独立的 `@` token 并唤起已有的文件提及下拉，
 * 复用 useAgent 的 resolveMentions 把文件内容注入正文。
 *
 * #232 审核修正：旧实现把 `@` 直接拼在光标处原文之前（`hello @ world`），
 * 随后 detectMention 取 `head.slice(at+1)` 得到 " world" —— 命中 `if (/\s/.test(query))`
 * 立刻 closeMention()，刚唤起的下拉被瞬间关掉；即使用户不选文件直接发送，
 * `@world` 还会被 resolveMentions 当成文件引用去解析，产生莫名其妙的注入或报错。
 *
 * 现在改为在文本末尾追加 `@`（不插空格）：query 为空 → 下拉正常展开全部候选；
 * 用户选中文件后 selectMention 会在该位置写入 `@<相对路径> `，原有文本完全不动。
 */
function openReference() {
  const el = editorRef.value;
  const sep = content.value && !/\s$/.test(content.value) ? " " : "";
  content.value = `${content.value}${sep}@`;
  const at = content.value.length - 1;
  nextTick(() => {
    if (el) {
      el.focus();
      el.setSelectionRange(at + 1, at + 1);
    }
    mentionAt.value = at;
    mentionQuery.value = "";
    mentionIndex.value = 0;
    mentionOpen.value = true;
  });
}

/** 技能：拉 /api/skills；选中后取 prompt 注入上下文 */
async function toggleSkillPanel() {
  skillPanelOpen.value = !skillPanelOpen.value;
  if (!skillPanelOpen.value) return;
  skillLoading.value = true; skillHint.value = "";
  try {
    const sid = useSessionStore().activeSessionId;
    const qs = sid ? `?workspaceId=${encodeURIComponent(sid)}` : "";
    const res = await fetch(`/api/skills${qs}`, { headers: { ...getAuthHeaders() } });
    const data = await res.json().catch(() => ({}));
    skills.value = Array.isArray(data.skills) ? data.skills : [];
    skillHint.value = data.hint || "";
  } catch {
    skills.value = []; skillHint.value = "技能列表加载失败";
  } finally { skillLoading.value = false; }
}
async function pickSkill(sk: { id: string; name: string }) {
  const sid = useSessionStore().activeSessionId;
  const qs = sid ? `?workspaceId=${encodeURIComponent(sid)}` : "";
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(sk.id)}${qs}`, { headers: { ...getAuthHeaders() } });
    if (!res.ok) { ElMessage.error("技能读取失败"); return; }
    const data = await res.json();
    addContext("skill", sk.name, String(data.prompt || data.content || ""));
    skillPanelOpen.value = false;
    ElMessage.success(`已挂载技能：${sk.name}`);
  } catch { ElMessage.error("技能读取失败"); }
}

// 可发送：有文本 或 有待上传图片（即使无文本，纯图片消息也允许发送）
const canSend = computed(() => !!content.value.trim() || pendingImages.value.length > 0 || attachedContexts.value.length > 0);

/** 触发文件选择对话框 */
function triggerImageUpload() {
  fileInputRef.value?.click();
}

/** 把一张图片文件读为 dataUrl 并加入待上传列表（约束：图片类型 + ≤10MB） */
function addImageFile(file: File) {
  if (!file.type.startsWith("image/")) return;
  if (file.size > 10 * 1024 * 1024) return; // 跳过超过 10MB 的图片
  const reader = new FileReader();
  reader.onload = () => {
    pendingImages.value.push({ dataUrl: reader.result as string });
  };
  reader.readAsDataURL(file);
}

/** 选择图片后读取为 dataUrl */
function onImageSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  for (const file of Array.from(input.files)) {
    addImageFile(file);
  }
  // 重置 input 以便重复选择同一文件
  input.value = "";
}

/** 粘贴识别图片：剪贴板含图片时（如截图）自动加入待上传列表 */
function onPaste(e: ClipboardEvent) {
  if (!supportsVision.value) return; // 非视觉模型不接收图片
  const items = e.clipboardData?.items;
  if (!items) return;
  let added = false;
  for (const item of items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        addImageFile(file);
        added = true;
      }
    }
  }
  if (added) e.preventDefault();
}

/** 移除待上传图片 */
function removeImage(index: number) {
  pendingImages.value.splice(index, 1);
}

// 输入高度行为（用户指定交互）：
//  - 未聚焦且无内容：1 行高度，下方配置区（路径/模型/上下文）不展示；
//  - 聚焦或已有内容：4~5 行起步并按内容增高，下方配置区展示；
//  - 输入框右上角图标点击：切换「对话区 70% 大编辑区」↔「4~5 行常态」，图标样式随之变化。
const expanded = ref(false);
/** 刚从展开态收起：保持 4 行（不回 1 行），直到用户失焦且清空内容才回 1 行 */
const recentlyExpanded = ref(false);
const expandedHeight = ref(0);
/** 单行高度（15px × 1.65 行高 ≈ 25px） */
const LINE_PX = 25;
/** 聚焦/内容态起步高度：4 行 */
const FOCUS_MIN_PX = LINE_PX * 4;
/** 聚焦/内容态自动增高的上限 */
const AUTO_MAX_PX = 360;

/** 下方配置区（路径/模型/上下文/附件栏）+ 展开按钮：仅在非 1 行态展示 */
const showToolbar = computed(
  () => isFocused.value || content.value.trim().length > 0 || expanded.value || recentlyExpanded.value || !!props.running,
);

/** 展开态高度：取对话面板（.chat-panel-v3）高度的 70% */
function computeExpandedHeight() {
  const panel = editorRef.value?.closest(".chat-panel-v3") as HTMLElement | null;
  expandedHeight.value = panel ? Math.round(panel.clientHeight * 0.7) : 480;
}

function toggleExpand() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    computeExpandedHeight();
  } else {
    recentlyExpanded.value = true; // 收起后保持 4 行，不回 1 行
  }
  nextTick(autoResize);
}

function onFocus() {
  isFocused.value = true;
  recentlyExpanded.value = false;
  autoResize();
}

function onBlur(e: FocusEvent) {
  isFocused.value = false;
  // 焦点移到 toolbar 内或展开按钮 → 不回 1 行，保持 toolbar 可见
  const rt = e.relatedTarget as HTMLElement | null;
  if (rt && (rt.closest(".card-toolbar") || rt.closest(".expand-btn"))) {
    recentlyExpanded.value = true; // 保持 toolbar 可见 + 4 行高度
    return;
  }
  // 失焦且无内容 → 回 1 行（清掉 recentlyExpanded）
  if (!content.value.trim()) recentlyExpanded.value = false;
  nextTick(autoResize);
}

function autoResize() {
  nextTick(() => {
    const el = editorRef.value;
    if (!el) return;
    if (expanded.value) {
      el.style.height = (expandedHeight.value || 480) + "px";
      return;
    }
    el.style.height = "auto";
    // 1 行仅当：未聚焦 + 无内容 + 非 recentlyExpanded
    const isIdle = !isFocused.value && !content.value.trim() && !recentlyExpanded.value;
    const min = isIdle ? LINE_PX : FOCUS_MIN_PX;
    el.style.height = Math.max(min, Math.min(el.scrollHeight, AUTO_MAX_PX)) + "px";
  });
}

// 展开态下窗口尺寸变化 → 重算 20% 高度
function onWindowResize() {
  if (expanded.value) computeExpandedHeight();
}
onMounted(() => {
  window.addEventListener("resize", onWindowResize);
  autoResize(); // 初始态：未聚焦无内容 → 1 行
});
onUnmounted(() => window.removeEventListener("resize", onWindowResize));

/** @input 总入口：先增高，再检测 @提及触发 */
function onInput() {
  autoResize();
  detectMention();
}

/** 检测光标前的 @query，命中则展开文件下拉 */
function detectMention() {
  const el = editorRef.value;
  if (!el) return;
  const caret = el.selectionStart ?? content.value.length;
  const head = content.value.slice(0, caret);
  const at = head.lastIndexOf("@");
  if (at === -1) {
    closeMention();
    return;
  }
  const prev = at === 0 ? " " : head[at - 1];
  if (at !== 0 && !/\s/.test(prev)) {
    closeMention();
    return;
  }
  const query = head.slice(at + 1);
  if (/\s/.test(query)) {
    closeMention();
    return;
  }
  mentionAt.value = at;
  mentionQuery.value = query;
  mentionIndex.value = 0;
  mentionOpen.value = true;
}

/** 选中一个文件：用相对路径替换 @query 并保持光标 */
function selectMention(f: { path: string; name: string; rel: string }) {
  const el = editorRef.value;
  const caret = el?.selectionStart ?? content.value.length;
  const at = mentionAt.value;
  if (at < 0) {
    closeMention();
    return;
  }
  const before = content.value.slice(0, at);
  const after = content.value.slice(caret);
  content.value = `${before}@${f.rel} ${after}`;
  closeMention();
  nextTick(() => {
    if (el) {
      const pos = before.length + f.rel.length + 2;
      el.focus();
      el.setSelectionRange(pos, pos);
    }
    autoResize();
  });
}

/** 关闭 @提及下拉 */
function closeMention() {
  mentionOpen.value = false;
  mentionAt.value = -1;
  mentionQuery.value = "";
}

// Enter 发送并清空（Shift+Enter 换行）；发送后复位高度 + 清空图片
function handleKeydown(e: KeyboardEvent) {
  // @提及下拉打开时，方向键/回车/Esc 用于选择，不触发发送
  if (mentionOpen.value) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      mentionIndex.value = Math.min(mentionIndex.value + 1, mentionFiles.value.length - 1);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      mentionIndex.value = Math.max(mentionIndex.value - 1, 0);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const f = mentionFiles.value[mentionIndex.value];
      if (f) selectMention(f);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      closeMention();
      return;
    }
  }
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
}

// 发送并清空输入框（Enter 与发送按钮共用，确保无论哪种方式发送后输入框都被清空）
function send() {
  if (!content.value.trim() && pendingImages.value.length === 0 && attachedContexts.value.length === 0) return;
  const imgs = pendingImages.value.length > 0 ? [...pendingImages.value] : undefined;
  emit("send", content.value, imgs, buildExtra());
  content.value = "";
  pendingImages.value = [];
  attachedContexts.value = [];
  recentlyExpanded.value = false;
  nextTick(() => { if (editorRef.value) editorRef.value.style.height = "auto"; autoResize(); });
}

// #24 指定发送：与 send() 类似但 emit "sendNow"（空闲直接发 / 运行中插队队首）
function sendNow() {
  if (!content.value.trim() && pendingImages.value.length === 0 && attachedContexts.value.length === 0) return;
  const imgs = pendingImages.value.length > 0 ? [...pendingImages.value] : undefined;
  emit("sendNow", content.value, imgs, buildExtra());
  content.value = "";
  pendingImages.value = [];
  attachedContexts.value = [];
  recentlyExpanded.value = false;
  nextTick(() => { if (editorRef.value) editorRef.value.style.height = "auto"; autoResize(); });
}

defineExpose({ content, focus: () => editorRef.value?.focus() });
</script>

<style scoped>
.task-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px 18px 8px;
  width: 100%;
  /* 去掉 680px 硬上限，让输入卡跟随对话区同宽（之前被 max-width 卡住、两侧留白） */
  max-width: 1100px;
  margin: 0 auto;
  transition: border-color 0.25s, box-shadow 0.25s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
}

/* 展开/收起输入框按钮：默认透明，悬浮 card-editor 时才显现 */
.expand-btn {
  position: absolute;
  top: 8px;
  right: 10px;
  z-index: 5;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: color 0.15s, border-color 0.15s, background 0.15s, opacity 0.2s;
  opacity: 0;
  pointer-events: none;
}
.card-editor:hover .expand-btn,
.task-card.focused .expand-btn,
.expand-btn.active {
  opacity: 1;
  pointer-events: auto;
}
.expand-btn.active {
  color: var(--accent);
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.12);
}
.expand-btn:hover {
  color: var(--accent);
  border-color: var(--accent);
}
.expand-btn.active {
  color: var(--accent);
  border-color: var(--accent);
  background: rgba(var(--accent-rgb), 0.12);
  opacity: 1;
  pointer-events: auto;
}

.task-card.focused {
  border-color: var(--accent);
  /* 聚焦辉光：内圈柔光 + 外圈呼吸光晕（滚动渐变，呼应参考产品的聚焦发光边框） */
  box-shadow:
    0 0 0 2px rgba(166, 227, 161, 0.16),
    0 0 18px rgba(166, 227, 161, 0.22),
    0 2px 12px rgba(0, 0, 0, 0.2);
  animation: focus-glow 2.4s ease-in-out infinite;
}
@keyframes focus-glow {
  0%, 100% {
    box-shadow:
      0 0 0 2px rgba(166, 227, 161, 0.16),
      0 0 14px rgba(166, 227, 161, 0.18),
      0 2px 12px rgba(0, 0, 0, 0.2);
  }
  50% {
    box-shadow:
      0 0 0 2px rgba(166, 227, 161, 0.22),
      0 0 22px rgba(166, 227, 161, 0.3),
      0 2px 12px rgba(0, 0, 0, 0.2);
  }
}

/* 问题10/§4.10：图片上传预览区 */
.image-preview-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.image-thumb {
  position: relative;
  width: 60px;
  height: 60px;
  border-radius: var(--radius);
  overflow: hidden;
  border: 1px solid var(--border);
}
.image-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.image-remove {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.6);
  color: white;
  border: none;
  font-size: 10px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.task-card.focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(166, 227, 161, 0.18), 0 2px 12px rgba(0, 0, 0, 0.2);
}

.card-editor {
  margin-bottom: 8px;
  position: relative;
}

/* P2 执行模式切换按钮：用 .toolbar-btn.mode-btn 提高特异性，覆盖基类 .toolbar-btn 的
   width:30px / max-width:80px（否则「⚡ 直接」这类带文字按钮会被挤成竖排）。 */
.toolbar-btn.mode-btn {
  width: auto;
  max-width: none;
  white-space: nowrap;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1;
  border-radius: 7px;
  color: var(--text-secondary);
  background: rgba(205, 214, 244, 0.06);
}
.toolbar-btn.mode-btn:hover {
  color: var(--accent);
  background: rgba(166, 227, 161, 0.12);
}

/* P2 @文件提及下拉 */
.mention-pop {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 20;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  overflow: hidden;
  max-height: 240px;
  overflow-y: auto;
}
.mention-list {
  display: flex;
  flex-direction: column;
}
.mention-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 7px 12px;
  cursor: pointer;
  font-size: 13px;
  border-bottom: 1px solid rgba(205, 214, 244, 0.05);
}
.mention-item:last-child {
  border-bottom: none;
}
.mention-item.active,
.mention-item:hover {
  background: rgba(166, 227, 161, 0.12);
}
.mention-name {
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
}
.mention-path {
  color: var(--text-muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mention-empty {
  padding: 10px 12px;
  font-size: 12px;
  color: var(--text-muted);
}

.card-textarea {
  width: 100%;
  /* 默认 1 行高度（25px）；聚焦/展开态由 JS 按状态改写 inline height */
  min-height: 25px;
  max-height: 360px;
  background: transparent;
  border: none;
  outline: none;
  resize: none;
  color: var(--text-primary);
  font-size: 15px;
  line-height: 1.65;
  font-family: var(--font-sans);
}

.card-textarea::placeholder {
  color: var(--text-muted);
  opacity: 0.6;
}

.card-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(205, 214, 244, 0.06);
}

.toolbar-row {
  display: flex;
  align-items: center;
  min-width: 0;
}

/* 第二行：工作区路径，左对齐，允许占满剩余宽度并截断显示 */
.toolbar-top {
  justify-content: flex-start;
  order: -1;
}
.toolbar-top :deep(.workspace-indicator) {
  max-width: 100%;
  flex: 1;
  justify-content: flex-start;
}
.toolbar-top :deep(.workspace-label) {
  max-width: none;
}

/* 第一行（底部）：左侧功能按钮 + 右侧模型/发送 */
.toolbar-bottom {
  justify-content: space-between;
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.tic-ctxbar {
  margin: 0 4px;
}

.toolbar-btn {
  max-width: 80px;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.12s, color 0.12s;
}

.toolbar-btn:hover {
  background: rgba(205, 214, 244, 0.06);
  color: var(--text-primary);
}

.send-btn {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: none;
  background: #2a2d3a;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s, color 0.2s, transform 0.15s, box-shadow 0.2s;
  flex-shrink: 0;
}

.send-btn.ready {
  background: var(--accent);
  color: #1e1e2e;
  box-shadow: 0 2px 8px rgba(166, 227, 161, 0.3);
}

.send-btn:hover:not(:disabled) {
  transform: scale(1.06);
}

.send-btn:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

/* #24 运行中：发送键入队态（橙黄描边提示「这会进队列」） */
.send-btn.queued {
  background: linear-gradient(135deg, #f9b44c, #f6a03c);
  color: #1e1e2e;
  box-shadow: 0 2px 8px rgba(249, 180, 76, 0.3);
}

/* #24 指定发送键（闪电） */
.send-now-btn {
  width: 30px;
  height: 30px;
  border-radius: 7px;
  background: rgba(166, 227, 161, 0.12);
  color: var(--accent);
  flex-shrink: 0;
}
.send-now-btn:hover {
  background: rgba(166, 227, 161, 0.22);
}

/* #24 停止键（方块） */
.stop-btn {
  width: 30px;
  height: 30px;
  border-radius: 7px;
  background: rgba(243, 139, 168, 0.14);
  color: #f38ba8;
  flex-shrink: 0;
}
.stop-btn:hover {
  background: rgba(243, 139, 168, 0.26);
}

/* #231/P07 附加上下文 chips 与技能面板 */
.ctx-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.ctx-chip {
  display: inline-flex; align-items: center; gap: 5px; max-width: 260px;
  padding: 3px 8px; border-radius: 999px; font-size: 11px;
  background: rgba(var(--accent-rgb), 0.1); color: var(--text-secondary);
  border: 1px solid var(--border);
}
.ctx-chip b { color: var(--accent); font-weight: 600; }
.ctx-remove { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: 14px; line-height: 1; padding: 0 2px; }
.ctx-remove:hover { color: var(--danger); }
.skill-panel {
  margin-bottom: 8px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--bg-input); max-height: 220px; overflow: auto;
}
.skill-head { padding: 6px 10px; font-size: 11px; font-weight: 600; color: var(--text-muted); border-bottom: 1px solid var(--border); }
.skill-hint { padding: 10px; font-size: 12px; color: var(--text-muted); }
.skill-item { display: flex; flex-direction: column; gap: 2px; padding: 7px 10px; cursor: pointer; }
.skill-item:hover { background: rgba(var(--accent-rgb), 0.1); }
.skill-name { font-size: 12px; font-weight: 600; color: var(--text-primary); }
.skill-desc { font-size: 11px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
