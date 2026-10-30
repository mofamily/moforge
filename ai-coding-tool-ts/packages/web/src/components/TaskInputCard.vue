<template>
  <div class="task-card" :class="{ focused: isFocused }">
    <!-- 问题10/§4.10：图片上传预览区 -->
    <div v-if="pendingImages.length > 0" class="image-preview-row">
      <div v-for="(img, i) in pendingImages" :key="i" class="image-thumb">
        <img :src="img.dataUrl" alt="预览" />
        <button class="image-remove" @click="removeImage(i)">×</button>
      </div>
    </div>
    <div class="card-editor">
      <textarea
        ref="editorRef"
        v-model="content"
        class="card-textarea"
        :placeholder="placeholder"
        :rows="1"
        @focus="isFocused = true"
        @blur="isFocused = false"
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
    <div class="card-toolbar">
      <!-- 第一行（底部）：左侧功能按钮 + 右侧模型选择/发送 -->
      <div class="toolbar-row toolbar-bottom">
        <div class="toolbar-left">
          <button class="toolbar-btn" title="添加附件" @click="$emit('attach')">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <button class="toolbar-btn" title="引用文件" @click="$emit('reference')">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
          </button>
          <button class="toolbar-btn" title="调用技能" @click="$emit('skill')">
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
          <!-- 问题10/§4.10：图片上传按钮（仅当前模型支持图像输入时展示） -->
          <button v-if="supportsVision" class="toolbar-btn" title="上传图片" @click="triggerImageUpload">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
          </button>
          <input ref="fileInputRef" type="file" accept="image/*" multiple style="display:none" @change="onImageSelect" />
        </div>
        <div class="toolbar-right">
          <ModelSelector v-if="models.length" :model-id="modelId" :models="models" @select="(v: string) => emit('update:modelId', v)" />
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
import { ref, computed, nextTick } from "vue";
import ModelSelector from "./ModelSelector.vue";
import ContextUsageBar from "./ContextUsageBar.vue";
import WorkspaceIndicator from "./WorkspaceIndicator.vue";
import { useProjectStore } from "../stores/project";
import { useSettingsStore } from "../stores/settings";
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
  send: [content: string, images?: { dataUrl: string }[]];
  stop: [];
  /** #24 指定发送：让 Agent 立即处理这条（空闲直接发 / 运行中插队队首） */
  sendNow: [content: string, images?: { dataUrl: string }[]];
  attach: [];
  reference: [];
  skill: [];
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

// 可发送：有文本 或 有待上传图片（即使无文本，纯图片消息也允许发送）
const canSend = computed(() => !!content.value.trim() || pendingImages.value.length > 0);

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

// 输入时按内容高度自动增高，最高 360px 后滚动
function autoResize() {
  nextTick(() => {
    const el = editorRef.value;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 360) + "px";
  });
}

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
  if (!content.value.trim() && pendingImages.value.length === 0) return;
  const imgs = pendingImages.value.length > 0 ? [...pendingImages.value] : undefined;
  emit("send", content.value, imgs);
  content.value = "";
  pendingImages.value = [];
  nextTick(() => { if (editorRef.value) editorRef.value.style.height = "auto"; });
}

// #24 指定发送：与 send() 类似但 emit "sendNow"（空闲直接发 / 运行中插队队首）
function sendNow() {
  if (!content.value.trim() && pendingImages.value.length === 0) return;
  const imgs = pendingImages.value.length > 0 ? [...pendingImages.value] : undefined;
  emit("sendNow", content.value, imgs);
  content.value = "";
  pendingImages.value = [];
  nextTick(() => { if (editorRef.value) editorRef.value.style.height = "auto"; });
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
  min-height: 48px;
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
</style>
