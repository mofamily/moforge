// 测试直接使用真实本地内核，不安装依赖、不创建 node_modules、不触碰真实 registry。
import { registerHooks } from "node:module";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
let kernel;
try {
  kernel = require.resolve("@mofamily/kernel");
} catch {
  // 未安装时退回本地内核：目录由环境变量给出，仓库里不写死机器路径
  const local = process.env.MOFAMILY_KERNEL_PATH?.trim();
  if (!local) {
    throw new Error(
      "找不到 @mofamily/kernel：请先执行 pnpm install，或设置 MOFAMILY_KERNEL_PATH 指向已构建的本地内核目录",
    );
  }
  kernel = path.resolve(local, "dist/index.js");
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@mofamily/kernel") {
      return { url: pathToFileURL(kernel).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
