import { ref } from "vue";

/**
 * #199 A：中栏「Agent 轨迹」全宽视图开关。
 * 模块级单例，供 ChatPanelV3（渲染全宽视图）与 RightPanelV3（联动入口）共享，
 * 保证只有一份 TracePanel 实例、只有一条切换状态，避免双实例重复拉取轨迹。
 */
export const traceViewOpen = ref(false);

export function toggleTraceView(next?: boolean): void {
  traceViewOpen.value = typeof next === "boolean" ? next : !traceViewOpen.value;
}
