// 测试直接使用真实本地内核，不安装依赖、不创建 node_modules、不触碰真实 registry。
import { registerHooks } from "node:module";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
let kernel;
try {
  kernel = require.resolve("@mofamily/kernel");
} catch {
  kernel = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../../../../../../../../15_mofamily/mokernel/dist/index.js",
  );
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@mofamily/kernel") {
      return { url: pathToFileURL(kernel).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
