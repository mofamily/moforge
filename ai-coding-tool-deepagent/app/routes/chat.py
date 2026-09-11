"""聊天 REST 接口：send/cancel/messages/task-state + 次要端点（stub）。

POST /api/chat/send 立即返回 accepted，真正的流式事件走 /ws/chat。
"""

from __future__ import annotations

from fastapi import APIRouter, Body, HTTPException, Query

from app.agent.runner import start_run
from app.models import ChatMessage
from app.session.manager import session_manager

router = APIRouter()


def _parse_message(message) -> tuple[str, list[str]]:
    """把前端发来的 message 解析为 (text, image_urls)。

    前端 sendMessage 在带图时把 message 写成 VisionContent[]：
      [{type:"text", text}, ...{type:"image_url", image_url:{url: dataUrl, detail}}]
    不带图时是纯字符串。图片 url 为 base64 data URL。
    """
    if isinstance(message, str):
        return message, []
    if isinstance(message, list):
        text_parts: list[str] = []
        images: list[str] = []
        for block in message:
            if not isinstance(block, dict):
                continue
            btype = block.get("type")
            if btype == "text":
                text_parts.append(block.get("text", ""))
            elif btype == "image_url":
                url = (block.get("image_url") or {}).get("url")
                if url:
                    images.append(url)
        return "\n".join(p for p in text_parts if p), images
    return str(message), []


@router.post("/api/chat/send")
def chat_send(body: dict = Body(default={})):
    session_id = body.get("sessionId")
    message = body.get("message")
    config = body.get("config") or {}
    if not session_id:
        raise HTTPException(status_code=400, detail="sessionId required")
    if not message:
        raise HTTPException(status_code=400, detail="message required")
    if config.get("providerId") is None:
        config["providerId"] = "deepseek"

    session = session_manager.get_or_create(session_id)
    project_path = config.get("projectPath", "") or ""
    if project_path:
        session.workspace_root = project_path
        session.project_path = project_path

    text, image_urls = _parse_message(message)
    session.add_message(ChatMessage(
        role="user",
        content=text,
        images=[{"dataUrl": u} for u in image_urls] or None,
    ))

    start_run(session, text, config, image_urls=image_urls)
    return {
        "sessionId": session_id,
        "status": "accepted",
        "message": "Agent started, connect via WebSocket to receive events",
    }


@router.post("/api/chat/cancel")
def chat_cancel(body: dict = Body(default={})):
    session_id = body.get("sessionId")
    session = session_manager.get(session_id) if session_id else None
    if session:
        session.cancelled = True
    return {"sessionId": session_id, "status": "cancelled"}


@router.get("/api/chat/messages")
def chat_messages(session_id: str = Query("")):
    session = session_manager.get(session_id) if session_id else None
    if not session:
        return []
    return [m.model_dump() for m in session.get_messages()]


@router.get("/api/chat/task-state")
def chat_task_state(session_id: str = Query("")):
    session = session_manager.get(session_id) if session_id else None
    if not session:
        from app.models import TaskStateSnapshot

        return TaskStateSnapshot().model_dump()
    return session.get_task_state().model_dump()


# ---------------- 次要端点（保持前端不报错，v1 为 stub） ----------------

@router.get("/api/chat/semantic-search")
def semantic_search(session_id: str = Query(""), q: str = Query(""), limit: int = Query(5)):
    return {"results": [], "degraded": True}


@router.post("/api/chat/apply-diff")
def apply_diff(body: dict = Body(default={})):
    # TODO(v2): 按 accepted 数组把 newContent 应用到文件
    return {"ok": True, "path": body.get("path", ""), "length": len(body.get("newContent", ""))}


@router.get("/api/chat/thoughts")
def get_thoughts(session_id: str = Query("")):
    return []


@router.post("/api/chat/thoughts")
def post_thoughts(body: dict = Body(default={})):
    return {"ok": True}


@router.post("/api/chat/thoughts/hide")
def hide_thoughts(body: dict = Body(default={})):
    return {"ok": True}


@router.get("/api/chat/replay-events")
def replay_events(session_id: str = Query("")):
    return []


@router.post("/api/chat/tool-rerun")
def tool_rerun(body: dict = Body(default={})):
    return {"ok": True}
