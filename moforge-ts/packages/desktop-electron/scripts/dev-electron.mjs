// #226 开发态启动 Electron（墨桥 E-03 防再犯）
// 背景：宿主 shell/IDE 若残留 ELECTRON_RUN_AS_NODE=1，Electron 会被当成纯 Node 启动，
// 报错是 `TypeError: Cannot read properties of undefined (reading 'exports')` 之类，
// 极易误判成「主进程 ESM/CJS 写坏了」。这里在 spawn 前显式剔除该变量，
// 让「环境问题」在启动脚本这一层就被消掉，而不是等报错后再去排查。
import { spawn } from "node:child_process";
import electronPath from "electron";

const env = {
  ...process.env,
  MOFORGE_DEV_URL: process.env.MOFORGE_DEV_URL || "http://localhost:1422",
};
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, ["."], { stdio: "inherit", env });
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
