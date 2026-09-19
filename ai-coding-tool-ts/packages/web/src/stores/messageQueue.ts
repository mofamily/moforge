import { defineStore } from "pinia";
import { ref, watch } from "vue";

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
  status: "queued" | "sending";
  createdAt: number;
}

const LS_PREFIX = "mofang-queue-";

function lsKey(sid: string): string {
  return `${LS_PREFIX}${sid}`;
}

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

  function items(sid: string): QueuedMessage[] {
    load(sid);
    return queues.value[sid] || [];
  }

  function count(sid: string): number {
    load(sid);
    return (queues.value[sid] || []).length;
  }

  /** 入队。priority=true 时插到队首（用于「指定发送」）。返回新条目 id */
  function enqueue(
    sid: string,
    content: string,
    images?: { dataUrl: string }[],
    opts?: { priority?: boolean },
  ): string {
    load(sid);
    const id = genId();
    const item: QueuedMessage = { id, content, images, status: "queued", createdAt: Date.now() };
    const list = queues.value[sid] || (queues.value[sid] = []);
    if (opts?.priority) list.unshift(item);
    else list.push(item);
    return id;
  }

  /** 出队首条并返回（已发送的消息落库，不再保留在队列） */
  function dequeue(sid: string): QueuedMessage | undefined {
    load(sid);
    const list = queues.value[sid];
    if (!list || !list.length) return undefined;
    const [first] = list;
    first.status = "sending";
    queues.value[sid] = list.slice(1);
    return first;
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

  function clear(sid: string) {
    load(sid);
    queues.value[sid] = [];
  }

  return { queues, load, items, count, enqueue, dequeue, take, remove, edit, move, promote, clear };
});
