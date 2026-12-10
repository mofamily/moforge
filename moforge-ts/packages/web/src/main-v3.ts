/**
 * 应用唯一入口（V3 终态版）：配置 Monaco Web Worker 环境（供 CodeEditor 复用），
 * 全量注册 Element Plus（NF-5 UI 框架），挂载 AppV3 三栏布局。
 */
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";

const monacoEnvironmentTarget = self as typeof self & {
  MonacoEnvironment?: { getWorker: (workerId: string | undefined, label: string) => Worker };
};
monacoEnvironmentTarget.MonacoEnvironment = {
/**
 * 创建/获取 Web Worker（按 label 区分用途），把耗时解析移出主线程。
 * @param _workerId 预留的 worker id（当前未用）
 * @param label worker 用途标签
 */
  getWorker(_workerId: string | undefined, label: string) {
    if (label === "json") return new JsonWorker();
    if (label === "css" || label === "scss" || label === "less") return new CssWorker();
    if (label === "html" || label === "handlebars" || label === "razor") return new HtmlWorker();
    if (label === "typescript" || label === "javascript") return new TsWorker();
    return new EditorWorker();
  },
};

import { createApp, defineComponent, h, ref, type Component } from "vue";
import { createPinia } from "pinia";
import ElementPlus from "element-plus";
import "element-plus/dist/index.css";
import "element-plus/theme-chalk/dark/css-vars.css";
import App from "./AppV3.vue";
import DataDirGuide from "./components/DataDirGuide.vue";
import "./styles/main-v3.css";
import "./styles/element-override.css";

// 桌面端标记：Electron 隐藏系统标题栏、原生按钮浮于右上角，渲染层据此把顶部
// 区域设为可拖拽标题栏并给原生按钮留位。web 独立运行时该桥不存在，样式不生效。
if (window.moforgeDesktop?.isDesktop) {
  document.body.classList.add("moforge-desktop");
}

/**
 * v4 配置弹窗守卫：App 始终挂载，needsSetup=true 时叠加 DataDirGuide 强制弹窗。
 * 用户明确要求 Web 首启/配置缺失走弹窗而不是独立全屏页；引导服务仍在后端提供 setup API。
 * 查询失败时也强制弹窗，避免用户停留在拿不到数据的业务界面里“看起来正常”。
 */
const setupRequired = ref(false);
const setupChecked = ref(false);

async function checkSetup(): Promise<void> {
  try {
    const res = await fetch("/api/setup/status", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { needsSetup?: boolean };
    setupRequired.value = data.needsSetup === true;
  } catch {
    setupRequired.value = true;
  } finally {
    setupChecked.value = true;
  }
}

const Root = defineComponent({
  name: "MoForgeRoot",
  setup() {
    return () => [
      h(App),
      setupChecked.value && setupRequired.value ? h(DataDirGuide) : null,
    ];
  },
});

function mount(root: Component): void {
  const app = createApp(root);
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount("#app");
}

void checkSetup().finally(() => mount(Root));
