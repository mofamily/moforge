/**
 * 应用入口（带 Monaco 编辑器的版本）：配置 Monaco Web Worker 环境后挂载 Vue 应用。
 *
 * 通过 `self.MonacoEnvironment.getWorker` 按语言标签返回对应 Worker，
 * 使代码编辑器在不阻塞主线程的情况下提供语法高亮与校验。
 */
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";

const monacoEnvironmentTarget = self as typeof self & {
  MonacoEnvironment?: {
    getWorker: (workerId: string | undefined, label: string) => Worker;
  };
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
import App from "./App.vue";
import "@/components/styles/main.css";
import "@/styles/main-v2.css";

const app = createApp(App);
app.use(createPinia());
app.mount("#app");
