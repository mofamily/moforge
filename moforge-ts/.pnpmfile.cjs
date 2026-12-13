/**
 * pnpm 安装钩子：让 @mofamily/kernel 可以选择「远程源」或「本地仓库」。
 *
 * 默认：按 packages/web/package.json 里的版本号从 npm registry 安装，仓库里不出现任何机器路径。
 * 本地联调：设置环境变量 MOFAMILY_KERNEL_PATH 为本地内核目录（含已构建的 dist/），再执行 pnpm install；
 *          本钩子会在解析前把依赖改写为 link:<该目录>，不改动 package.json。
 *
 * 注意：
 * - 本地内核需先自行执行 npm run build（link: 不会触发 prepare）。
 * - 本地模式会把 link: 写进 pnpm-lock.yaml，提交前请删掉环境变量再执行一次 pnpm install 还原。
 */
const DEP = "@mofamily/kernel";
const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];

function readPackage(pkg, context) {
  const local = process.env.MOFAMILY_KERNEL_PATH?.trim();
  if (!local) return pkg;

  for (const field of FIELDS) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object" || !(DEP in deps)) continue;
    const spec = deps[DEP];
    // 已经是本地路径（link:/file:）或工作区协议时不改写
    if (typeof spec !== "string" || /^(link|file|workspace):/.test(spec)) continue;
    // pnpm 的 link: 规范用正斜杠：Windows 反斜杠统一转换，并去掉末尾多余的分隔符
    const target = local.replace(/\\/g, "/").replace(/\/+$/, "");
    deps[DEP] = `link:${target}`;
    context?.log?.(`${DEP}: ${spec} -> ${deps[DEP]}（MOFAMILY_KERNEL_PATH）`);
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
