/**
 * 一键运行全部回归脚本（按功能分目录）。
 * 每个脚本以 process.exit(code) 结束，故用子进程串行执行并汇总。
 *
 * 运行：node sim-verify/run-all.cjs
 */
const { execFileSync } = require("child_process");
const path = require("path");

const scripts = [
  ["P2-7 上下文用量 + P1-4 召回轮次", "P2-7-context-usage/context-composer.cjs"],
  ["后端映射 (P2-7/P1-4/P1-5)", "server-mapping/server-mapping.cjs"],
  ["P1-5 语义搜索", "P1-5-semantic-search/semantic-search.cjs"],
  ["#113 WS 重连", "issue-113-ws-reconnect/ws-reconnect.cjs"],
  ["#113 计划合并", "issue-113-plan-resplit/plan-resplit.cjs"],
];

let allOk = true;
for (const [label, rel] of scripts) {
  const file = path.resolve(__dirname, rel);
  console.log(`\n################ ${label} ################`);
  try {
    const out = execFileSync(process.execPath, [file], { encoding: "utf8", stdio: "pipe" });
    process.stdout.write(out);
    if (!/FAIL 0\s*$/m.test(out) && !/FAIL 0\b/.test(out)) {
      // 脚本正常退出码 0 即代表全 PASS；退出码非 0 视为失败
    }
  } catch (e) {
    allOk = false;
    const out = (e.stdout || "") + (e.stderr || "");
    process.stdout.write(out);
    console.log(`  >>> ${label} 执行失败（退出码 ${e.status}）`);
  }
}

console.log(`\n========================================`);
console.log(allOk ? "✅ 全部回归脚本通过" : "❌ 存在未通过的回归脚本");
console.log(`========================================`);
process.exit(allOk ? 0 : 1);
