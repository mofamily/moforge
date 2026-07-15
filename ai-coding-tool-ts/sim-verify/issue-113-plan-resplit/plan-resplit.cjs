/**
 * 功能回归：#113 plan_resplit 步骤合并（逻辑镜像）
 *
 * 忠实复刻 packages/web/src/stores/task.ts 的 mergePlanSteps：
 *   按 id 增量合并；已存在步骤保留其执行状态（不覆盖 completed/failed），
 *   仅用新数据补全结构字段；新增步骤直接追加；未建 plan 时兜底跳过。
 *
 * 运行：node sim-verify/issue-113-plan-resplit/plan-resplit.cjs
 */
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ PASS:", name); }
  else { fail++; console.log("  ❌ FAIL:", name, extra !== undefined ? "=> " + JSON.stringify(extra) : ""); }
}

// 忠实复刻 task store 的 mergePlanSteps
function mergePlanSteps(plan, steps, incoming) {
  if (!plan) return steps; // 兜底：未建 plan 时不处理
  const byId = new Map(steps.map((s) => [s.id, s]));
  for (const inc of incoming) {
    const ex = byId.get(inc.id);
    if (ex) {
      ex.title = inc.title;
      ex.description = inc.description ?? ex.description;
      ex.dependencies = inc.dependencies ?? ex.dependencies;
      ex.parentStepId = inc.parentStepId ?? ex.parentStepId;
      ex.depth = inc.depth ?? ex.depth;
      ex.path = inc.path ?? ex.path;
      ex.safety = inc.safety ?? ex.safety;
      ex.complexity = inc.complexity ?? ex.complexity;
    } else {
      byId.set(inc.id, { ...inc });
    }
  }
  return Array.from(byId.values());
}

console.log("\n=== #113 plan_resplit 步骤合并（保留已完成状态） ===");
{
  const basePlan = { planId: "p1", status: "running" };
  const baseSteps = [
    { id: "s1", title: "旧标题1", status: "completed", description: "d1" },
    { id: "s2", title: "旧标题2", status: "running", description: "d2" },
    { id: "s3", title: "旧标题3", status: "pending", description: "d3" },
  ];
  const resplit = [
    { id: "s1", title: "新标题1", status: "pending", description: "d1-new" }, // 重新分解但保留 completed
    { id: "s2", title: "新标题2", status: "pending", description: "d2-new" },
    { id: "s4", title: "新增步骤", status: "pending", description: "d4" },      // 全新步骤
  ];
  const merged = mergePlanSteps(basePlan, baseSteps, resplit);
  check("合并后共 4 步（3 旧 + 1 新）", merged.length === 4, merged.map((m) => m.id));
  const m1 = merged.find((m) => m.id === "s1");
  check("已完成步骤 s1 状态被保留（不被 resplit 的 pending 覆盖）", m1.status === "completed", m1);
  check("s1 结构字段用新数据补全（title 更新）", m1.title === "新标题1", m1);
  check("新增步骤 s4 被追加且 status=pending", !!merged.find((m) => m.id === "s4" && m.status === "pending"));
  check("未建 plan 时合并被兜底跳过（不丢原步骤）",
    JSON.stringify(mergePlanSteps(null, baseSteps, resplit).map((m) => m.id)) === JSON.stringify(["s1", "s2", "s3"]));
}

console.log(`\n=== [#113 计划合并] 结果：PASS ${pass} / FAIL ${fail} ===`);
process.exit(fail === 0 ? 0 : 1);
