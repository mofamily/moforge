// 创建时间：2026-11-10 01:41:03 · #216 element 套入口：直接执行 web V3 入口（AppV3 + Monaco Worker + ElementPlus）
// 桌面原生能力（目录对话框/系统通知）由 preload contextBridge 提供，web 源码经 window.moforgeDesktop 识别。
import "@/main-v3";

// #242：web V3 入口（上面的副作用 import）已完成 app.mount("#app")，此刻首屏已真实渲染：
// ① 移除启动画面（淡出后删节点，避免挡住交互）；
// ② 通知主进程显示窗口——相比 ready-to-show（HTML 首帧）晚，消除冷启动「空白窗十秒」。
// 非桌面环境（web 独立运行）无此桥，但 splash 只存在于 element/index.html，web 侧无此节点。
{
  const splash = document.getElementById("moforge-splash");
  if (splash) {
    splash.style.opacity = "0";
    window.setTimeout(() => splash.remove(), 260);
  }
  window.moforgeDesktop?.appReady();
}

// #226（墨桥 E-01）把 preload 静默失效变成可见错误：
// preload 产物若被输出成 ESM（例如包上被加了 "type":"module"），sandbox 下 Electron 不会执行它，
// window.moforgeDesktop 就是 undefined；而 web 侧全部用可选链兜底，于是表现成
// 「目录选择/系统通知/通知点击跳转全都没反应」且控制台零报错。桌面入口第一屏先断言一次。
if (typeof window.moforgeDesktop !== "object") {
  console.error(
    "[墨坊] preload 未生效：window.moforgeDesktop 不存在，原生能力（目录选择/系统通知/通知跳转）将静默失效。" +
      "请检查 dist-electron/preload.js 是否存在且为 CommonJS 产物（sandbox 下不支持 ESM preload）。",
  );
}