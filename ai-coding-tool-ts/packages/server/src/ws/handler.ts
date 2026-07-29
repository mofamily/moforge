/**
 * WebSocket 消息处理器
 *
 * 协议设计（与 @ai-tool/core 的 AgentEvent 对齐，2026-07 修订）：
 *
 * 客户端 -> 服务端（由 AgentBridge 处理）:
 *   { type: "chat", id: "uuid", content: "用户消息", config: {...} }  发起一次 Agent 运行
 *   { type: "cancel" }                                               取消当前运行
 *   { type: "interrupt_result", interruptId, result }                HITL 中断（审批/选择/输入）结果
 *   —— 其余控制消息由 AgentBridge 通过 WS 直达后端：
 *      confirm_result / plan_confirm_result / interrupt_result / trust_list / trust_revoke
 *
 * 服务端 -> 客户端（AgentEvent 原样透传，附带 id 用于前端关联流式响应）:
 *   { type: "text", content }                          流式文本增量
 *   { type: "thinking", phase: "plan"|"step"|"chat", content }  深度思考/规划推理/对话期实时推理流（§H2）
 *   { type: "tool_start", toolName, toolCallId, params, requiresApproval, riskLevel }  工具调用开始
 *   { type: "tool_end", toolName, toolCallId, result }          工具调用结束
 *   { type: "task_plan", planId, steps }                       计划生成
 *   { type: "task_step", planId, stepId, stepIndex, status, detail, result, retryCount }  步骤进度
 *   { type: "task_done", summary }                             任务完成
 *   { type: "task_pause", planId, stepId, reason, message }    任务暂停（需人工处理）
 *   { type: "task_plan_confirm", planId, stepsCount, pendingSteps }  计划确认
 *   { type: "plan_resplit", planId, steps, reason }           计划动态调整
 *   { type: "interrupt", interruptId, kind, title, message, options, impact, riskLevel }  中断-恢复（HITL）
 *   { type: "file_changed", filePath }                        文件变更通知
 *   { type: "context_info", metadata }                        上下文组装信息
 *   { type: "context_usage", usage }                          上下文 token 用量
 *   { type: "error", message }                               错误
 *   { type: "done", cancelled? }                             运行结束
 *   { type: "close" }                                        连接关闭
 */

import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import type { InterruptResponse } from "@ai-tool/core";
import { AgentBridge, type BridgeConfig } from "../agent-bridge";

/** 客户端发往服务端的消息联合类型 */
interface WsMessage {
  /** 消息类型：chat=发起对话 / cancel=取消 / interrupt_result=中断（HITL 审批）结果 */
  type: "chat" | "cancel" | "interrupt_result";
  /** 消息唯一 id，用于前端关联流式响应（chat 时携带） */
  id?: string;
  /** chat 时的用户文本 */
  content?: string;
  /** chat 时的运行配置 */
  config?: BridgeConfig;
  /** interrupt_result 时的中断唯一 id（回传锚点） */
  interruptId?: string;
  /** interrupt_result 时的用户响应（confirm/choice/input） */
  result?: InterruptResponse;
}

// 活跃连接表：维护每个 WebSocket 对应的 AgentBridge 及其当前对话 id。
// 用 Map 是因为连接生命周期不固定，需要以连接为键快速增删与查表。
const activeAgents = new Map<WebSocket, { bridge: AgentBridge; currentId: string | null }>();

/**
 * 初始化 WebSocket 服务并绑定到给定 HTTP server。
 *
 * 在 /ws 路径上监听连接；每个连接对应一个独立的 AgentBridge 实例，
 * 通过消息类型分发到对话、取消或审批处理分支。
 *
 * @param server 共享的 HTTP server（与 Express 同端口）
 */
export function setupWebSocket(server: Server): void {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws: WebSocket) => {
    // 每个连接新建独立 bridge，避免不同客户端会话互相干扰
    const bridge = new AgentBridge();
    activeAgents.set(ws, { bridge, currentId: null });

    ws.on("message", async (data: Buffer) => {
      let msg: WsMessage;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        // 协议契约：非法 JSON 直接报错并终止本次处理
        ws.send(JSON.stringify({ type: "error", message: "消息格式无效" }));
        return;
      }

      // 取消分支：置位 bridge.cancelled，等待中的 Agent 循环会在事件边界退出
      if (msg.type === "cancel") {
        bridge.cancel();
        ws.send(JSON.stringify({ type: "done" }));
        return;
      }

      // 中断分支（HITL 审批）：解锁 agent-bridge 中挂起的中断等待
      if (msg.type === "interrupt_result") {
        const entry = activeAgents.get(ws);
        if (entry && msg.interruptId) {
          entry.bridge.resolveInterrupt(
            msg.interruptId,
            msg.result ?? { kind: "confirm", approved: true }
          );
        }
        return;
      }

      // 对话分支：触发 Agent 运行，并将流式事件回写给客户端
      if (msg.type === "chat" && msg.content && msg.config) {
        const entry = activeAgents.get(ws);
        if (entry) {
          entry.currentId = msg.id || null;
        }

        await bridge.run(msg.content, msg.config, (event) => {
          // 仅当连接仍打开时才回写，避免连接已关闭导致 send 异常
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ ...event, id: msg.id }));
          }
        });
      }
    });

    // 连接关闭：取消运行并清理映射，防止悬挂的 bridge 占资源
    ws.on("close", () => {
      bridge.cancel();
      activeAgents.delete(ws);
    });

    // 连接出错：与关闭同等对待，确保资源释放
    ws.on("error", () => {
      bridge.cancel();
      activeAgents.delete(ws);
    });
  });
}
