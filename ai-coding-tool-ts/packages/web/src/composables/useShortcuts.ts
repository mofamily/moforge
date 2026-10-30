/**
 * UseShortcuts。
 *
 * 导出符号：useShortcuts。
 */
import { onMounted, onUnmounted } from "vue";
import { useTaskStore } from "../stores/task";
import { useAgent } from "./useAgent";

/**
 * useShortcuts —— 全局键盘快捷键（§10.6）。
 *
 * 在根组件挂载一次即可，集中处理应用级快捷键；与具体卡片解耦：
 * 需要操作任务卡本地状态（折叠/标注/重放）的，通过 taskStore 的信号计数触发，
 * 由 TaskCard 侧的 watch 响应，避免全局逻辑直接依赖组件实例。
 *
 * 约定（输入框/文本域内除 Esc 外一律不拦截，避免影响正常打字）：
 * - Esc        取消当前中断 / 停止运行中的任务
 * - Ctrl + .   折叠 / 展开任务卡
 * - Ctrl + R   打开一键重放
 * - Ctrl + Enter  标注当前规划期思考并沉淀（📌）
 */
export function useShortcuts() {
  const taskStore = useTaskStore();
  const agent = useAgent();

/**
 * 判断事件目标是否为输入框/文本域/可编辑元素（用于快捷键是否应放行打字）。
 * @param el 事件目标
 * @returns 是输入类元素则为 true
 */
  function isTypingTarget(el: EventTarget | null): boolean {
    const t = el as HTMLElement | null;
    if (!t) return false;
    const tag = t.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || t.isContentEditable;
  }

/**
 * 全局键盘处理：Esc 取消中断/停止任务；Ctrl+. 折叠、Ctrl+R 重放、Ctrl+Enter 标注（输入框内除 Esc 外不拦截）。
 * @param e 键盘事件
 */
  function onKeydown(e: KeyboardEvent) {
    const ctrl = e.ctrlKey || e.metaKey;
    const typing = isTypingTarget(e.target);

    // Esc:优先取消中断,其次停止运行中的任务(输入框内也允许)
    if (e.key === "Escape") {
      if (taskStore.pendingInterrupt) {
        // #180：Esc 不能只本地关卡。旧实现 clearInterrupt() 后 core 仍在 awaitInterrupt，
        // 会白等到超时（interruptTimeoutAction=wait 时永久挂起），表现为「卡没了但任务不动」。
        // confirm 卡有明确的「拒绝」语义，回传 approved:false 让 core 立即解锁并回流 LLM。
        const view = taskStore.pendingInterrupt;
        if (view.kind === "confirm") {
          agent.submitInterrupt({ kind: "confirm", approved: false, reason: "用户按 Esc 取消" });
          e.preventDefault();
        }
        // choice / input / batch 没有「空答案」这一态：静默丢弃必然让 core 干等，
        // 所以这里不再关卡——请作答，或点「停止任务」（cancel 会统一解锁挂起中断）。
      } else if ((agent as any).isRunning?.value) {
        (agent as any).cancelSession?.();
        e.preventDefault();
      }
      return;
    }

    if (!ctrl) return;
    // 组合键在输入框内也生效(不影响普通打字),但需排除浏览器占用的高频键
    if (e.key === "." ) {
      e.preventDefault();
      taskStore.bumpCollapse();
    } else if (e.key === "r" || e.key === "R") {
      // Ctrl+R 默认是刷新,这里拦截用于重放(仅当存在任务时)
      if (taskStore.plan) {
        e.preventDefault();
        taskStore.bumpReplay();
      }
    } else if (e.key === "Enter") {
      if (!typing) {
        e.preventDefault();
        taskStore.bumpPin();
      }
    }
  }

  onMounted(() => window.addEventListener("keydown", onKeydown));
  onUnmounted(() => window.removeEventListener("keydown", onKeydown));
}
