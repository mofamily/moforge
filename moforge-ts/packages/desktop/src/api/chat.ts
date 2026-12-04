/**
 * Chat。
 *
 * 导出符号：createChatWS。
 */
import type { WSMessage } from "../types";



/**

 * createChatWS — 创建与后端的聊天 WebSocket 连接。

 *

 * 职责：按当前页面协议（ws / wss）与 host 拼接 /ws/chat?sessionId= 地址，

 * 封装连接就绪 Promise（wsReady）、事件订阅（onEvent / offEvent）以及发送 / 取消 / 关闭方法。

 * 仅在收到 "connected" 帧后才 resolve wsReady，保证后续事件不丢失。

 *

 * @param sessionId 会话标识，用于后端将该连接与会话上下文关联

 * @returns WebSocket 句柄与一系列控制方法

 */

export function createChatWS(sessionId: string): {

  ws: WebSocket;

  wsReady: Promise<void>;

  onEvent: (handler: (msg: WSMessage) => void) => void;

  offEvent: (handler: (msg: WSMessage) => void) => void;

  send: (data: string) => void;

  sendCancel: () => void;

  close: () => void;

} {

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";

  const wsUrl = `${protocol}//${location.host}/ws/chat?sessionId=${sessionId}`;

  const ws = new WebSocket(wsUrl);



  let resolveReady: () => void;

  let rejectReady: (err: Error) => void;

  const wsReady = new Promise<void>((resolve, reject) => {

    resolveReady = resolve;

    rejectReady = reject;

  });



  const handlers = new Set<(msg: WSMessage) => void>();



  ws.addEventListener("message", (event) => {

    try {

      const msg: WSMessage = JSON.parse(event.data);

      if (msg.type === "connected") {

        resolveReady();

      }

      handlers.forEach((h) => h(msg));

    } catch {

      /* ignore malformed messages */

    }

  });



  ws.addEventListener("error", () => {

    rejectReady(new Error("WebSocket connection failed"));

  });



  ws.addEventListener("close", () => {

    rejectReady(new Error("WebSocket closed before ready"));

  });



/**
 * 订阅 WebSocket 消息事件。
 * @param handler 消息回调
 */
  function onEvent(handler: (msg: WSMessage) => void) {

    handlers.add(handler);

  }



/**
 * 取消订阅 WebSocket 消息事件。
 * @param handler 消息回调
 */
  function offEvent(handler: (msg: WSMessage) => void) {

    handlers.delete(handler);

  }



/**
 * 发送原始字符串数据到 WebSocket（如取消指令 JSON）。
 * @param data 待发送字符串
 */
  function send(data: string) {

    if (ws.readyState === WebSocket.OPEN) {

      ws.send(data);

    }

  }



/**
 * 发送取消指令（连接可用时）。
 */
  function sendCancel() {

    if (ws.readyState === WebSocket.OPEN) {

      ws.send(JSON.stringify({ type: "cancel" }));

    }

  }



/**
 * 关闭 WebSocket 连接。
 */
  function close() {

    ws.close();

  }



  return { ws, wsReady, onEvent, offEvent, send, sendCancel, close };

}

