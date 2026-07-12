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
import "./components/styles/main.css";
import "./styles/main-v2.css";

const app = createApp(App);
app.use(createPinia());
app.mount("#app");
