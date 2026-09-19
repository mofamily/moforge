<template>
  <div class="perm-tab" ref="tabRef">
    <!-- 侧边目录：撑满侧边区域的全高侧栏（#41 已移除顶部标题），导航项内部吸顶保持可用 -->
    <aside class="perm-side" aria-label="本页分组导航">
      <div class="perm-side-nav">
        <button
          v-for="(s, i) in sections"
          :key="s.label"
          type="button"
          class="perm-side-item"
          :class="{ active: activeSec === i }"
          @click="scrollToSection(i)"
        >
          <span class="perm-side-dot"></span>
          <span class="perm-side-label">{{ s.label }}</span>
        </button>
      </div>
    </aside>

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

    <SettingCard
      title="各命令细项权限"
      desc="在档位之上对单个命令做覆盖；留「跟随档位」即按上面预设裁决。硬底线命令（删文件 / git push 等）不受「放行」影响"
    >
      <div class="tool-override-head">
        <span class="to-col to-name">命令</span>
        <span class="to-col to-risk">风险</span>
        <span class="to-col to-ctrl">覆盖策略</span>
      </div>
      <div class="tool-override-list">
        <div class="tool-override-row" v-for="t in toolOptions" :key="t.name">
          <span class="to-name">
            <code>{{ t.name }}</code>
            <em v-if="t.label">（{{ t.label }}）</em>
          </span>
          <span class="to-risk" :class="'risk-' + t.risk">{{ riskLabel(t.risk) }}</span>
          <span class="to-ctrl">
            <div class="seg">
              <button
                v-for="s in overrideStates"
                :key="s.value"
                class="seg-btn"
                :class="{ active: currentOverride(t.name) === s.value }"
                @click="setOverride(t.name, s.value)"
              >
                {{ s.label }}
              </button>
            </div>
          </span>
        </div>
      </div>
      <div class="to-foot">
        已自定义 <strong>{{ overrideCount }}</strong> 个命令；其余跟随「{{ currentPresetName }}」档位。
        <button class="to-reset" @click="resetOverrides">清空全部自定义</button>
      </div>
    </SettingCard>

    <SettingCard
      title="信任管理（记住的授权）"
      desc="你在确认弹窗勾选「记住」后，该命令同类调用后续不再打断。此处可查看与收回"
    >
      <div class="trust-head">
        <button class="trust-refresh" @click="loadTrust" :disabled="trustLoading">
          {{ trustLoading ? '加载中…' : '刷新列表' }}
        </button>
        <span class="trust-count">共 {{ trustGrants.length }} 条</span>
      </div>
      <div v-if="trustError" class="trust-error">加载失败：{{ trustError }}</div>
      <div v-else-if="trustGrants.length === 0" class="trust-empty">
        暂无「记住的授权」。下次工具确认时勾选「记住」，会出现在这里。
      </div>
      <div v-else class="trust-list">
        <div class="trust-row" v-for="g in trustGrants" :key="g.id">
          <span class="trust-tool"><code>{{ g.toolName }}</code></span>
          <span class="trust-risk" :class="'risk-' + g.riskClass">{{ riskLabel(g.riskClass) }}</span>
          <span class="trust-time">{{ formatTime(g.grantedAt) }}</span>
          <button class="trust-revoke" @click="revoke(g)">收回</button>
        </div>
      </div>
    </SettingCard>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from "vue";
import { ElMessage } from "element-plus";
import { useSettingsStore } from "../stores/settings";
import { getAuthHeaders } from "../api/auth";
import SettingCard from "./SettingCard.vue";

const settingsStore = useSettingsStore();

/* ----------------------------- 侧边目录导航 ----------------------------- */
/** 目录项：与下方 5 张卡片按渲染顺序一一对应（无需给卡片加 id） */
const sections = [
  { label: '权限预设' },
  { label: '硬底线' },
  { label: '监督粒度' },
  { label: '各命令细项权限' },
  { label: '信任管理' },
];
const activeSec = ref(0);
const tabRef = ref<HTMLElement | null>(null);

/** 本 Tab 的直接子卡片（SettingCard 根节点即 .setting-card） */
function sectionCards(): HTMLElement[] {
  const root = tabRef.value;
  if (!root) return [];
  return Array.from(root.querySelectorAll(':scope > .setting-card')) as HTMLElement[];
}

/** 设置弹窗右侧的内容滚动容器（.sp-content 在父组件 SettingsPanel 内） */
function scrollContainer(): HTMLElement | null {
  return (tabRef.value?.closest('.sp-content') as HTMLElement) || null;
}

/** 点击目录项：在滚动容器内平滑滚到对应卡片（留 12px 顶部余量） */
function scrollToSection(index: number) {
  const container = scrollContainer();
  const el = sectionCards()[index];
  if (!container || !el) return;
  const delta = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
  container.scrollTo({ top: container.scrollTop + delta - 12, behavior: 'smooth' });
  activeSec.value = index;
}

/** 内容滚动时高亮当前所在分组（取已越过顶部阈值的最靠后一项） */
function onContentScroll() {
  const container = scrollContainer();
  if (!container) return;
  const cTop = container.getBoundingClientRect().top;
  let cur = 0;
  sectionCards().forEach((el, i) => {
    if (el.getBoundingClientRect().top - cTop <= 48) cur = i;
  });
  activeSec.value = cur;
}

onMounted(() => {
  scrollContainer()?.addEventListener('scroll', onContentScroll, { passive: true });
});
onBeforeUnmount(() => {
  scrollContainer()?.removeEventListener('scroll', onContentScroll);
});

type Preset = 'autonomous' | 'balanced' | 'cautious' | 'strict';
type Supervision = 'off' | 'step' | 'risky-only' | 'full';
type OverrideValue = 'auto' | 'allow' | 'deny' | 'ask';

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

/** 各命令细项覆盖 UI：name 必须与 core 工具注册名一致（见 tool-registry） */
const toolOptions: Array<{ name: string; label: string; risk: string }> = [
  { name: 'read_file', label: '读文件', risk: 'safe' },
  { name: 'list_files', label: '列目录', risk: 'safe' },
  { name: 'grep', label: '搜索', risk: 'safe' },
  { name: 'glob', label: '匹配', risk: 'safe' },
  { name: 'write_file', label: '写文件', risk: 'write' },
  { name: 'edit_file', label: '改文件', risk: 'write' },
  { name: 'delete_file', label: '删文件', risk: 'destructive' },
  { name: 'bash', label: '执行命令', risk: 'execute' },
  { name: 'git_status', label: 'git 状态', risk: 'safe' },
  { name: 'git_diff', label: 'git 差异', risk: 'safe' },
  { name: 'git_commit', label: 'git 提交', risk: 'write' },
  { name: 'git_push', label: 'git 推送', risk: 'destructive' },
  { name: 'web_fetch', label: '网页抓取', risk: 'safe' },
  { name: 'rag_search', label: '记忆检索', risk: 'safe' },
  { name: 'build', label: '构建', risk: 'execute' },
  { name: 'test', label: '测试', risk: 'execute' },
];

const overrideStates: Array<{ value: OverrideValue; label: string }> = [
  { value: 'auto', label: '跟随档位' },
  { value: 'allow', label: '放行' },
  { value: 'deny', label: '封锁' },
  { value: 'ask', label: '每次确认可记' },
];

function riskLabel(risk: string): string {
  return (
    {
      safe: '安全',
      write: '写入',
      execute: '执行',
      destructive: '危险',
    } as Record<string, string>
  )[risk] || risk;
}

const overrideCount = computed(() => Object.keys(settingsStore.settings.toolPermissions).length);

// 当前某命令的覆盖值（未设置=auto 跟随档位）
function currentOverride(name: string): OverrideValue {
  const v = settingsStore.settings.toolPermissions[name];
  return (v as OverrideValue) || 'auto';
}

// 设置/清除某命令覆盖：auto 即从 map 删除，确保「跟随档位」不残留脏数据
function setOverride(name: string, value: OverrideValue) {
  const next: Record<string, 'allow' | 'deny' | 'ask'> = { ...settingsStore.settings.toolPermissions };
  if (value === 'auto') {
    delete next[name];
  } else {
    next[name] = value;
  }
  settingsStore.updateSettings({ toolPermissions: next });
  // 立即持久化 + 随下一条消息热更新到 agent（§4.8 端到端生效）
  void settingsStore.saveToServer();
}

function resetOverrides() {
  settingsStore.updateSettings({ toolPermissions: {} });
  void settingsStore.saveToServer();
}

// 预设 / 监督切换后立即落盘，避免刷新后丢失（此前只改内存、不保存，是「设置无效」的主因之一）
function persist() {
  void settingsStore.saveToServer();
}

function handlePresetChange() {
  settingsStore.settings.permissionPreset = permissionPreset.value;
  switch (permissionPreset.value) {
    case 'autonomous':
      supervision.value = 'off';
      break;
    case 'balanced':
      supervision.value = 'step';
      break;
    case 'cautious':
      supervision.value = 'step';
      break;
    case 'strict':
      supervision.value = 'full';
      break;
  }
  settingsStore.settings.supervision = supervision.value;
  persist();
}

function handleSupervisionChange() {
  settingsStore.settings.supervision = supervision.value;
  persist();
}

/* ----------------------------- 信任管理 ----------------------------- */
interface TrustGrant {
  id: string;
  toolName: string;
  riskClass: string;
  grantedAt: string;
  expiresAt: string | null;
}
const trustGrants = ref<TrustGrant[]>([]);
const trustLoading = ref(false);
const trustError = ref('');

async function loadTrust() {
  trustLoading.value = true;
  trustError.value = '';
  try {
    const res = await fetch('/api/trust/list', { headers: { ...getAuthHeaders() } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    trustGrants.value = data.grants || [];
  } catch (e: any) {
    trustError.value = e?.message || 'unknown';
  } finally {
    trustLoading.value = false;
  }
}

async function revoke(g: TrustGrant) {
  try {
    const res = await fetch('/api/trust/revoke', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ toolName: g.toolName, riskClass: g.riskClass }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    ElMessage.success(`已收回对 ${g.toolName} 的记住授权`);
    await loadTrust();
  } catch (e: any) {
    ElMessage.error('收回失败：' + (e?.message || 'unknown'));
  }
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

onMounted(loadTrust);
</script>

<style scoped>
/* 本页：左「目录」+ 右「卡片」两列网格；卡片为直接子级（SettingCard 根节点），
   无需额外包裹层即可分列。 */
.perm-tab {
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr);
  gap: 20px 24px;
  /* #41：目录列撑满整列高度（原 align-items:start 使侧栏只占内容高、下半段空着） */
  align-items: stretch;
}

/* #41：侧边目录 = 撑满侧边区域的全高侧栏（底色 + 右边框），不再只占内容高度。
   导航项放在内部 .perm-side-nav 里吸顶，侧栏全高时导航仍随滚动可见。 */
.perm-side {
  grid-column: 1;
  grid-row: 1 / -1;
  align-self: stretch;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  /* #41：左侧/上/下用负边距抵消父级 .sp-content 的 24px padding，
     使侧栏贴边撑满「整个侧边区域」（否则只是内容区里一块浮动的窄条）。
     注：-24px 与 SettingsPanel 的 .sp-content padding 保持一致。 */
  margin: -24px 0 -24px -24px;
  padding: 24px 12px 24px 24px;
  border-right: 1px solid var(--border);
  background: var(--bg-secondary);
}
.perm-side-nav {
  position: sticky;
  top: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.perm-side-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s, color 0.15s;
}
.perm-side-item:hover {
  background: var(--bg-input);
  color: var(--text-primary);
}
.perm-side-item.active {
  background: rgba(var(--accent-rgb), 0.12);
  color: var(--accent);
  font-weight: 600;
}
.perm-side-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--border);
  flex-shrink: 0;
  transition: background 0.15s;
}
.perm-side-item.active .perm-side-dot {
  background: var(--accent);
}
.perm-side-label {
  line-height: 1.3;
}

/* 5 张卡片全部落在右列 */
.perm-tab > .setting-card {
  grid-column: 2;
}

/* 窄屏隐藏侧边目录，卡片占满整行 */
@media (max-width: 760px) {
  .perm-tab {
    grid-template-columns: minmax(0, 1fr);
  }
  .perm-side {
    display: none;
  }
}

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
  padding: 4px 0;
}
.bottomline-icon { font-size: 16px; line-height: 1.5; flex-shrink: 0; }
.bottomline-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.bottomline-desc { font-size: 12px; color: var(--text-muted); margin-top: 4px; line-height: 1.5; }

/* 各命令细项覆盖 */
.tool-override-head,
.tool-override-row {
  display: grid;
  /* minmax(0,…) 允许列收缩，避免「覆盖策略」里的分段按钮把网格撑出卡片 */
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 0.7fr) minmax(0, 2fr);
  align-items: center;
  gap: 12px;
}
.tool-override-head {
  padding: 0 0 8px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border);
}
.tool-override-list {
  display: flex;
  flex-direction: column;
}
.tool-override-row {
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.to-ctrl { min-width: 0; }
.tool-override-row:last-child { border-bottom: none; }
.to-name code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--text-primary);
  background: var(--bg-input);
  padding: 2px 6px;
  border-radius: 5px;
}
.to-name em { font-style: normal; font-size: 12px; color: var(--text-muted); }
.to-risk {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 6px;
  text-align: center;
}
.risk-safe { color: #1a7f37; background: rgba(26, 127, 55, 0.12); }
.risk-write { color: #b5791a; background: rgba(181, 121, 26, 0.14); }
.risk-execute { color: #8957e5; background: rgba(137, 87, 229, 0.14); }
.risk-destructive { color: #cf222e; background: rgba(207, 34, 46, 0.14); }

.seg {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
.seg-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  padding: 6px 10px;
  cursor: pointer;
  border-right: 1px solid var(--border);
  transition: background 0.12s, color 0.12s;
  white-space: nowrap;
}
.seg-btn:last-child { border-right: none; }
.seg-btn:hover { background: var(--bg-input); color: var(--text-primary); }
.seg-btn.active {
  background: var(--accent);
  color: #fff;
  font-weight: 600;
}
.to-foot {
  margin-top: 12px;
  font-size: 12px;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  gap: 10px;
}
.to-reset {
  margin-left: auto;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.to-reset:hover { border-color: var(--danger); color: var(--danger); }

/* 信任管理 */
.trust-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}
.trust-refresh {
  background: var(--bg-input);
  border: 1px solid var(--border);
  color: var(--text-primary);
  font-size: 12px;
  padding: 5px 12px;
  border-radius: 6px;
  cursor: pointer;
}
.trust-refresh:hover:not(:disabled) { border-color: var(--accent); }
.trust-refresh:disabled { opacity: 0.6; cursor: not-allowed; }
.trust-count { font-size: 12px; color: var(--text-muted); }
.trust-error { color: var(--danger); font-size: 13px; }
.trust-empty {
  font-size: 13px;
  color: var(--text-muted);
  padding: 14px;
  background: var(--bg-input);
  border-radius: 8px;
  line-height: 1.6;
}
.trust-list { display: flex; flex-direction: column; gap: 8px; }
.trust-row {
  display: grid;
  grid-template-columns: 1.4fr 0.7fr 1.4fr auto;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: var(--bg-input);
  border-radius: 8px;
}
.trust-tool code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--text-primary);
}
.trust-time { font-size: 12px; color: var(--text-muted); }
.trust-revoke {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--danger);
  font-size: 12px;
  padding: 4px 12px;
  border-radius: 6px;
  cursor: pointer;
}
.trust-revoke:hover { background: rgba(207, 34, 46, 0.1); }
</style>
