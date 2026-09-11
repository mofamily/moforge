"""WebSocket 聊天端点：/ws/chat?sessionId=...[&token=...]

协议对齐前端 packages/web/src/types/ws.ts：
- 连接后先下发 {type:"connected",...}（前端 createChatWS 必须等到这个才 resolve）。
- 服务端 -> 客户端：通过 session 事件总线推送（文本/工具/计划/中断/done/error…）。
- 客户端 -> 服务端：cancel / interrupt_result / trust_list / trust_revoke。
"""

from __future__ import annotations

import asyncio
import json
import os
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.models import ev_connected, ev_trust_list
from app.session.manager import session_manager

router = APIRouter()
AUTH_TOKEN = os.getenv("AUTH_TOKEN", "")


def _grants_list(session) -> list[dict]:
    out = []
    for tool, _ in session.trust_grants.items():
        out.append({
            "id": tool, "toolName": tool, "riskClass": "remembered",
            "grantedAt": int(time.time() * 1000), "expiresAt": None,
        })
    return out


async def _handle_client(session, msg: dict) -> None:
    mtype = msg.get("type")
    if mtype == "cancel":
        session.cancelled = True
        # 若正处于计划级确认等待，取消等同于拒绝，唤醒阻塞的 runner 线程
        if session.plan_confirm_future is not None and not session.plan_confirm_future.done():
            session.resolve_plan_confirm(False)
        # 立即唤醒所有挂起的工具级 HITL 审批（视为拒绝），避免 runner 线程卡在
        # future.result(timeout=tool_timeout) 直到超时才退出（用户点取消应马上停）
        for iid in list(session.interrupts.keys()):
            session.resolve_interrupt(iid, {"approved": False, "reason": "用户取消"})
    elif mtype == "interrupt_result":
        iid = msg.get("interruptId")
        result = msg.get("result", {})
        if session.resolve_interrupt(iid, result):
            # remember 信任授权
            if isinstance(result, dict) and result.get("remember"):
                kind = result.get("kind")
                # 从待确认 meta 反查 tool 名（meta 里存了 tool）
                meta = session.interrupts.get(iid)
                tool = (meta[1].get("tool") if meta else None)
                if tool:
                    session.trust_grants[tool] = True
    elif mtype == "plan_confirm_result":
        # 前端 useAgent.planConfirmResponse(approved) 回传；approved 决定计划门是否放行
        session.resolve_plan_confirm(bool(msg.get("approved")))
    elif mtype == "trust_list":
        # 直接在该连接上回推（不走事件总线，避免广播给所有连接）
        return  # 实际下发在 recv_loop 里处理
    elif mtype == "trust_revoke":
        tool = (msg.get("toolName") or (msg.get("params") or {}).get("toolName"))
        if tool:
            session.trust_grants.pop(tool, None)


@router.websocket("/ws/chat")
async def ws_chat(websocket: WebSocket):
    session_id = websocket.query_params.get("sessionId") or "default"
    token = websocket.query_params.get("token")

    if AUTH_TOKEN and token != AUTH_TOKEN:
        await websocket.close(code=4401)
        return

    session = session_manager.get_or_create(session_id)
    await websocket.accept()
    await websocket.send_json(
        ev_connected(session_id, f"{session_id}-{int(time.time() * 1000)}")
    )

    queue = session.subscribe()

    async def recv_loop():
        while True:
            try:
                raw = await websocket.receive_text()
            except WebSocketDisconnect:
                return
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            mtype = msg.get("type")
            if mtype == "trust_list":
                await websocket.send_json(ev_trust_list(_grants_list(session)))
                continue
            if mtype == "trust_revoke":
                tool = msg.get("toolName") or (msg.get("params") or {}).get("toolName")
                if tool:
                    session.trust_grants.pop(tool, None)
                await websocket.send_json(ev_trust_list(_grants_list(session)))
                continue
            await _handle_client(session, msg)

    recv_task = asyncio.create_task(recv_loop())
    try:
        while True:
            event = await queue.get()
            await websocket.send_json(event)
    except WebSocketDisconnect:
        pass
    finally:
        recv_task.cancel()
        session.unsubscribe(queue)
        try:
            await recv_task
        except Exception:
            pass
