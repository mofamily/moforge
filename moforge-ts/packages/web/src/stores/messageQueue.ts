/**
 * MessageQueue。
 *
 * 导出符号：QueuedMessage, useMessageQueueStore。
 */
import { defineStore } from "pinia";

import { ref, watch } from "vue";

import { chatApi } from "../api/chat";



/**

 * 待发送消息队列 — 每个会话（sessionId）一份，支持在 Agent 执行中累积用户消息，

 * 待当前回合结束自动按 FIFO 顺序补发；也支持「指定发送」（插队队首）与编辑/重排/删除。

 *

 * 设计要点（对应 #24 需求）：

 * - 场景1（补充上一问）：运行中发送 = 入队；当前轮结束自动补发（或点「指定发送」插队队首）。

 * - 场景2（批量）：连发多条 = 全部入队，逐条自动跟上。

 * - 持久化：按 sessionId 存 localStorage（`mofang-queue-<sid>`），关闭/切会话/刷新后重进不丢。

 * - 已发出的消息自然变成普通消息（本就落库），不在此队列中。

 */

export interface QueuedMessage {

  id: string;

  content: string;

  images?: { dataUrl: string }[];

  /** #231/P07：附件/技能附加上下文，随消息下发但不进气泡 */
  extra?: string;

  status: "queued" | "sending" | "failed";

  /** #219：发送失败原因，供面板显式展示，不再静默滞留。 */

  failReason?: string;

  createdAt: number;

  /** 前端队列优先级（§3.1 priority 策略的前端非破坏性实现）：数值越大越先发；0=普通（按手动顺序 FIFO）。不会因此丢弃任何消息。 */

  priority?: number;

}



const LS_PREFIX = "mofang-queue-";



/**
 * 生成本会话消息队列在 localStorage 的键名。
 * @param sid 会话 ID
 * @returns localStorage 键
 */
function lsKey(sid: string): string {

  return `${LS_PREFIX}${sid}`;

}



/**
 * 生成队列消息的唯一 ID（基于时间戳+随机）。
 * @returns 唯一 ID 字符串
 */
function genId(): string {

  try {

    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {

      return crypto.randomUUID();

    }

  } catch { /* ignore */ }

  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

}



export const useMessageQueueStore = defineStore("messageQueue", () => {

  /** sessionId -> 队列 */

  const queues = ref<Record<string, QueuedMessage[]>>({});



  // 任意会话队列变更 → 按 sessionId 持久化到 localStorage（已刷新/关闭不丢）

  watch(

    queues,

    (val) => {

      for (const sid of Object.keys(val)) {

        try {

          localStorage.setItem(lsKey(sid), JSON.stringify(val[sid] || []));

        } catch { /* localStorage 不可用时忽略 */ }

      }

    },

    { deep: true },

  );



  /** 从 localStorage 懒加载某会话的队列到内存（仅首次） */

  function load(sid: string) {

    if (!sid) return;

    if (queues.value[sid]) return; // 已在内存

    let list: QueuedMessage[] = [];

    try {

      const raw = localStorage.getItem(lsKey(sid));

      if (raw) list = JSON.parse(raw) as QueuedMessage[];

    } catch { /* ignore */ }

    queues.value[sid] = Array.isArray(list) ? list.filter((q) => q && q.content != null) : [];

  }



/**
 * 读取某会话的排队消息列表（响应式）。
 * @param sid 会话 ID
 * @returns 消息数组
 */
  function items(sid: string): QueuedMessage[] {

    load(sid);

    return queues.value[sid] || [];

  }



/**
 * 读取某会话排队消息数量（响应式）。
 * @param sid 会话 ID
 * @returns 数量
 */
  function count(sid: string): number {

    load(sid);

    return (queues.value[sid] || []).length;

  }



  /** 入队。priority=true 时插到队首（用于「指定发送」）。返回新条目 id */

  function enqueue(

    sid: string,

    content: string,

    images?: { dataUrl: string }[],

    opts?: { priority?: boolean; extra?: string },

  ): string {

    load(sid);

    const id = genId();

    const item: QueuedMessage = {

      id,

      content,

      images,

      extra: opts?.extra,

      status: "queued",

      createdAt: Date.now(),

      priority: opts?.priority ? 1 : 0,

    };

    const list = queues.value[sid] || (queues.value[sid] = []);

    if (opts?.priority) list.unshift(item);

    else list.push(item);

    return id;

  }



  /**

   * 出队并返回下一条待发消息（已发送的消息落库，不再保留在队列）。

   * §3.1 priority 策略的前端非破坏性实现：优先取 priority 最大者；同优先级按手动顺序（数组靠前优先）。

   * 永不因「队列满」而丢弃消息——前端待发送队列是「用户已输入未发出」的缓冲，保证不丢。

   */

  function dequeue(sid: string): QueuedMessage | undefined {

    load(sid);

    const list = queues.value[sid];

    if (!list || !list.length) return undefined;

    let bestIdx = 0;

    for (let i = 1; i < list.length; i++) {

      const pa = list[i].priority ?? 0;

      const pb = list[bestIdx].priority ?? 0;

      if (pa > pb) bestIdx = i; // 仅当优先级更高才前移；同优先级保持手动顺序

    }

    const [item] = list.splice(bestIdx, 1);

    item.status = "sending";

    queues.value[sid] = list;

    return item;

  }



  /**

   * 预览队首待发消息（不出队）。P2-8：drainNext 先 peek，发送成功后再 dequeue，

   * 发送失败时条目仍保留在队列中，避免消息丢失。

   */

  function peek(sid: string): QueuedMessage | undefined {

    load(sid);

    const list = queues.value[sid];

    if (!list || !list.length) return undefined;

    let bestIdx = 0;

    for (let i = 1; i < list.length; i++) {

      const pa = list[i].priority ?? 0;

      const pb = list[bestIdx].priority ?? 0;

      if (pa > pb) bestIdx = i; // 仅当优先级更高才前移；同优先级保持手动顺序

    }

    return list[bestIdx];

  }



  /** 取出指定 id 的条目（用于「立即发送」空闲时直接发） */

  function take(sid: string, id: string): QueuedMessage | undefined {

    load(sid);

    const list = queues.value[sid];

    if (!list) return undefined;

    const i = list.findIndex((q) => q.id === id);

    if (i < 0) return undefined;

    const [item] = list.splice(i, 1);

    item.status = "sending";

    queues.value[sid] = list;

    return item;

  }



/**
 * 从队列移除指定消息。
 * @param sid 会话 ID
 * @param id 消息 ID
 */
  function remove(sid: string, id: string) {

    load(sid);

    const list = queues.value[sid];

    if (!list) return;

    queues.value[sid] = list.filter((q) => q.id !== id);

  }



  /** 就地编辑（编辑后仍为 queued 状态，即「编辑后重新加入队列」） */

  function edit(sid: string, id: string, content: string) {

    load(sid);

    const q = queues.value[sid]?.find((x) => x.id === id);

    if (q) {

      q.content = content;

      q.status = "queued";

      q.failReason = undefined;

    }

  }



  /** 上移/下移一位（dir = -1 上，1 下） */

  function move(sid: string, id: string, dir: -1 | 1) {

    load(sid);

    const list = queues.value[sid];

    if (!list) return;

    const i = list.findIndex((q) => q.id === id);

    const j = i + dir;

    if (i < 0 || j < 0 || j >= list.length) return;

    const next = list.slice();

    [next[i], next[j]] = [next[j], next[i]];

    queues.value[sid] = next;

  }



  /** 置顶（「指定发送」运行中时插队队首） */

  function promote(sid: string, id: string) {

    load(sid);

    const list = queues.value[sid];

    if (!list) return;

    const i = list.findIndex((q) => q.id === id);

    if (i <= 0) return;

    const next = list.slice();

    const [q] = next.splice(i, 1);

    next.unshift(q);

    queues.value[sid] = next;

  }



  /** 设置某条消息的前端优先级（§3.1 priority 策略的前端开关；非破坏性，仅影响出队顺序，不丢弃消息） */

  function setPriority(sid: string, id: string, priority: number) {

    load(sid);

    const q = queues.value[sid]?.find((x) => x.id === id);

    if (q) q.priority = priority;

  }



/**
 * 清空某会话的排队消息。
 * @param sid 会话 ID
 */
  function clear(sid: string) {

    load(sid);

    queues.value[sid] = [];

  }



  // ─────────────────────────────────────────────────────────────

  // §3.1 服务端队列策略 / 深度（与前端待发送队列并列展示；后端队列为安全网，正常流程多为空）

  // ─────────────────────────────────────────────────────────────

  /** 每会话生效的服务端队列策略（serial / drop_oldest / priority / reject） */

  const queuePolicies = ref<Record<string, string>>({});

  /** 每会话服务端排队深度（后端 messageQueue 长度） */

  const queueDepths = ref<Record<string, number>>({});



  /** 由 task-state 快照初始化（切会话/轮询时调用，不触发 HTTP） */

  function syncServerPolicy(sid: string, policy: string) {

    if (sid) queuePolicies.value[sid] = policy || "serial";

  }

  /** 由 queue_state 事件实时更新（WS 处理时调用） */

  function setServerPolicy(sid: string, policy: string) {

    if (sid) queuePolicies.value[sid] = policy || "serial";

  }

  /** 由 queue_state 事件实时更新服务端排队深度 */

  function setServerDepth(sid: string, depth: number) {

    if (sid) queueDepths.value[sid] = depth || 0;

  }

  /** 调用后端接口切换服务端队列策略，并本地同步结果 */

  async function applyServerPolicy(sid: string, policy: string) {

    if (!sid) return;

    try {

      const res = await chatApi.setQueuePolicy(sid, policy);

      queuePolicies.value[sid] = res.policy || policy;

      queueDepths.value[sid] = res.queueDepth ?? 0;

    } catch (err) {

      console.warn("[messageQueue] 设置服务端队列策略失败:", err);

    }

  }

  /** 调用后端接口清空服务端排队消息（不中断在途任务） */

  async function clearServerQueue(sid: string) {

    if (!sid) return;

    try {

      await chatApi.clearBackendQueue(sid);

      queueDepths.value[sid] = 0;

    } catch (err) {

      console.warn("[messageQueue] 清空服务端队列失败:", err);

    }

  }



  /** #219：取「下一条可发送」消息（跳过 failed），并按前端优先级排序。 */
  function peekSendable(sid: string): QueuedMessage | undefined {
    load(sid);
    const list = queues.value[sid];
    if (!list || !list.length) return undefined;
    const cand = list.filter((q) => q.status !== "failed");
    if (!cand.length) return undefined;
    let best = cand[0];
    for (const q of cand) {
      if ((q.priority ?? 0) > (best.priority ?? 0)) best = q;
    }
    return best;
  }

  /** #219：发送失败显式标记（旧实现用 lastFailedQueueItemId 静默拉黑，用户看不出原因也无法操作）。 */
  function markFailed(sid: string, id: string, reason: string) {
    load(sid);
    const list = queues.value[sid];
    if (!list) return;
    const q = list.find((x) => x.id === id);
    if (!q) return;
    q.status = "failed";
    q.failReason = reason;
    queues.value[sid] = [...list];
  }

  /** #219：用户点「重试」→ 回到 queued 并清除失败原因，由 drainNext 自动补发。 */
  function resetFailed(sid: string, id: string) {
    load(sid);
    const list = queues.value[sid];
    if (!list) return;
    const q = list.find((x) => x.id === id);
    if (!q) return;
    q.status = "queued";
    q.failReason = undefined;
    queues.value[sid] = [...list];
  }

  /** #219：批量清除失败项（用户确认不需要重试时一键清干净，避免失败项长期占着队列）。 */
  function clearFailed(sid: string) {
    load(sid);
    const list = queues.value[sid];
    if (!list) return;
    queues.value[sid] = list.filter((q) => q.status !== "failed");
  }

  return {

    queues, load, items, count, enqueue, dequeue, peek, peekSendable, markFailed, resetFailed, clearFailed, take, remove, edit, move, promote, setPriority, clear,

    queuePolicies, queueDepths, syncServerPolicy, setServerPolicy, setServerDepth,

    applyServerPolicy, clearServerQueue,

  };

});

