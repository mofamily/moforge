/**
 * 应用入口（V3 终态版）：配置 Monaco Web Worker 环境（供 CodeEditor 复用），
 * 全量注册 Element Plus（NF-5 UI 框架），挂载 AppV3 三栏布局。
 *
 * 与 V1（main.ts）/ V2（main-v2.ts）一样为独立入口；UI 版本切换通过
 * StatusBar 的「V3 终态」选项整页跳转至 index-v3.html 实现。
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

import { createApp } from "vue";
import { createPinia } from "pinia";
import ElementPlus from "element-plus";
import "element-plus/dist/index.css";
import "element-plus/theme-chalk/dark/css-vars.css";
import App from "./AppV3.vue";
import "./styles/main-v3.css";
import "./styles/element-override.css";

// 标记当前 UI 版本，供 V3 专属 CSS 变量与逻辑识别
document.documentElement.setAttribute("data-ui-version", "v3");

const app = createApp(App);
app.use(createPinia());
app.use(ElementPlus);
app.mount("#app");
