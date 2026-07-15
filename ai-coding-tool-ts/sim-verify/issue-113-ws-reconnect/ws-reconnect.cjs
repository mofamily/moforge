/**
 * 功能回归：#113 WebSocket 自动重连状态机（逻辑镜像）
 *
 * 忠实复刻 packages/web/src/api/chat.ts 的 createChatWS：
 *   close/error -> 最多重连 5 次（每次下发 reconnecting）-> 超出后 reject + 下发 close；
 *   用户主动 close 后不再重连。
 * 因 createChatWS 依赖浏览器 WebSocket/location 全局，此处仅对「状态机」做等价建模验证。
 *
 * 运行：node sim-verify/issue-113-ws-reconnect/ws-reconnect.cjs
 */
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ✅ PASS:", name); }
  else { fail++; console.log("  ❌ FAIL:", name, extra !== undefined ? "=> " + JSON.stringify(extra) : ""); }
}

function makeWSModel() {
  let closedByUser = false, reconnectAttempts = 0;
  const MAX_RECONNECT = 5;
  const events = [];
  let rejected = false;
  function connect() { /* 真实实现会 new WebSocket；此处仅逻辑建模 */ }
  return {
    onError() {
      if (!closedByUser) events.push("error-log");
    },
    onClose() {
      if (closedByUser) { events.push("close"); return; }
      if (reconnectAttempts < MAX_RECONNECT) {
        reconnectAttempts++;
        events.push({ type: "reconnecting", attempt: reconnectAttempts });
        connect();
      } else {
        rejected = true;
        events.push("close");
      }
    },
    userClose() { closedByUser = true; events.push("close"); },
    state() { return { reconnectAttempts, rejected, events }; },
  };
}

console.log("\n=== #113 WS 自动重连状态机 ===");
{
  // 连续断开：前 5 次触发重连(attempt 1..5)，第 6 次触发放弃(reject + close)
  const ws1 = makeWSModel();
  for (let i = 0; i < 6; i++) ws1.onClose();
  const s1 = ws1.state();
  check("重连尝试累计到 5 次（MAX_RECONNECT）", s1.reconnectAttempts === 5, s1.reconnectAttempts);
  check("每次断开都下发 reconnecting(attempt 1..5)",
    s1.events.filter((e) => e.type === "reconnecting").length === 5 &&
    JSON.stringify(s1.events.filter((e) => e.type === "reconnecting").map((e) => e.attempt)) === JSON.stringify([1, 2, 3, 4, 5]),
    s1.events);
  check("超过上限(第6次断开)后 reject + 最终 close", s1.rejected === true && s1.events[s1.events.length - 1] === "close", s1.events);
}
{
  // 用户中途主动关闭：不再继续重连
  const ws2 = makeWSModel();
  ws2.onClose(); ws2.onClose();
  ws2.userClose();
  ws2.onClose();
  const s2 = ws2.state();
  const reconAfterUserClose = s2.events.slice(s2.events.indexOf("close")).filter((e) => e.type === "reconnecting").length;
  check("用户主动关闭后不再触发重连", reconAfterUserClose === 0, s2.events);
}

console.log(`\n=== [#113 重连] 结果：PASS ${pass} / FAIL ${fail} ===`);
process.exit(fail === 0 ? 0 : 1);
