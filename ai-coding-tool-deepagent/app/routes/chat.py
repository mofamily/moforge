"""聊天 REST 接口：send/cancel/messages/task-state + 次要端点。

POST /api/chat/send 立即返回 accepted，真正的流式事件走 /ws/chat。

次要端点（v2 已实装，不再是 stub）：
- /api/chat/semantic-search：走 RAG（zvec）语义检索，无索引/无 embedding 时优雅降级
- /api/chat/apply-diff：把前端确认后的 newContent 真实写入文件（强制路径防护）
- /api/chat/thoughts：思考记录持久化（GET/POST/hide）
- /api/chat/replay-events：回放本会话近期 WS 事件
- /api/chat/tool-rerun：按 toolCallId 或 toolName 重跑一次工具
"""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Body, HTTPException, Query

from app.agent import rag as rag_mod
from app.agent.runner import start_run
from app.agent.tools import RunContext, make_tools
from app.config import ProviderConfig, resolve_embedding_model
from app.models import ChatMessage, ev_file_changed
from app.session.manager import session_manager
from app.util.path import PathTraversalError, resolve_within_root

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
        # 取消时若正阻塞在计划确认门，唤醒它（视为拒绝）
        session.resolve_plan_confirm(False)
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


# ---------------- 次要端点（v2 实装） ----------------

def _build_run_context(session) -> RunContext:
    """用会话当前配置重建工具运行上下文（供 tool-rerun 复用同一套权限/超时设置）。"""
    return RunContext(
        session=session,
        workspace_root=session.workspace_root or ".",
        permission_preset=session.permission_preset or "balanced",
        tool_timeout=session.tool_timeout or 120,
        trust_grants=session.trust_grants,
        skills_dirs=[],
    )


def _session_provider(session) -> ProviderConfig | None:
    """用会话里记录的 provider 信息重建 ProviderConfig。"""
    if not session.base_url:
        return None
    p = ProviderConfig(
        id=session.provider_id or "deepseek",
        name="",
        baseURL=session.base_url,
        apiKey=session.api_key,
        model=session.model,
    )
    p.embeddingModel = resolve_embedding_model(p)
    return p


@router.get("/api/chat/semantic-search")
def semantic_search(session_id: str = Query(""), q: str = Query(""), limit: int = Query(5)):
    """语义检索：优先走 RAG（zvec）召回；无索引/无 embedding 时优雅降级并说明原因。"""
    if not session_id or not q:
        return {"results": [], "degraded": True, "reason": "缺少 sessionId 或查询词 q"}
    session = session_manager.get(session_id)
    if not session or not session.workspace_root:
        return {"results": [], "degraded": True, "reason": "会话不存在或未设置工作目录"}
    provider = _session_provider(session)
    if provider is None or not provider.embeddingModel:
        return {"results": [], "degraded": True,
                "reason": "当前 provider 无可用的 embedding 模型（deepseek 无公开 embedding 端点；请改用通义或本地 Ollama）"}
    try:
        hits = rag_mod.retrieve(session.workspace_root, provider, q, top_k=max(1, min(int(limit), 20)))
    except Exception as e:  # noqa: BLE001
        return {"results": [], "degraded": True, "reason": f"检索失败：{type(e).__name__}: {e}"}
    if not hits:
        return {"results": [], "degraded": True,
                "reason": "未检索到内容（请先调用 index_workspace 建立索引，或 zvec 未安装）"}
    return {
        "results": [
            {"source": h.get("source", ""), "content": h.get("content", ""), "score": h.get("score", 0.0)}
            for h in hits
        ],
        "degraded": False,
    }


@router.post("/api/chat/apply-diff")
def apply_diff(body: dict = Body(default={})):
    """把前端差异预览中用户 accepted 的新内容真实写入文件。

    前端已由用户确认差异，故此端点不再触发 HITL 二次确认；但**仍强制路径穿越防护**，
    只允许写入会话工作目录内，并广播 file_changed 事件。
    """
    session_id = body.get("sessionId", "")
    path = body.get("path", "")
    new_content = body.get("newContent", "")
    session = session_manager.get(session_id) if session_id else None
    if not path:
        raise HTTPException(status_code=400, detail="path required")
    root = session.workspace_root if (session and session.workspace_root) else ""
    if not root:
        raise HTTPException(status_code=400, detail="会话未设置工作目录，无法确定写入根路径")
    try:
        p = resolve_within_root(Path(root), path)
    except PathTraversalError as e:
        raise HTTPException(status_code=403, detail=f"路径越界：{e}")
    try:
        old = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(new_content, encoding="utf-8")
        if session:
            session.publish(ev_file_changed(
                path, "modify", old_content=old, new_content=new_content,
                additions=(new_content.count("\n") + 1) if new_content else 0,
            ))
        return {"ok": True, "path": path, "length": len(new_content)}
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"写入失败：{e}")


@router.get("/api/chat/thoughts")
def get_thoughts(session_id: str = Query(""), includeHidden: bool = Query(False)):
    session = session_manager.get(session_id) if session_id else None
    if not session:
        return []
    return session.get_thoughts(include_hidden=includeHidden)


@router.post("/api/chat/thoughts")
def post_thoughts(body: dict = Body(default={})):
    session_id = body.get("sessionId", "")
    session = session_manager.get(session_id) if session_id else None
    if not session:
        return {"ok": False, "error": "会话不存在"}
    return {"ok": True, "thought": session.add_thought(body)}


@router.post("/api/chat/thoughts/hide")
def hide_thoughts(body: dict = Body(default={})):
    session_id = body.get("sessionId", "")
    session = session_manager.get(session_id) if session_id else None
    if not session:
        return {"ok": False, "error": "会话不存在"}
    return {"ok": True, "hidden": session.hide_thoughts()}


@router.get("/api/chat/replay-events")
def replay_events(session_id: str = Query(""), limit: int = Query(1000)):
    """回放本会话近期 WS 事件（心跳已过滤，不占用回放额度）。"""
    session = session_manager.get(session_id) if session_id else None
    if not session:
        return []
    return session.get_replay_events(limit=limit)


@router.post("/api/chat/tool-rerun")
def tool_rerun(body: dict = Body(default={})):
    """重跑一次工具：可按 toolCallId 定位历史调用，或直接给 toolName + params。

    复用会话当前的权限预设/超时配置；写类工具仍会走 HITL 确认流程。
    """
    session_id = body.get("sessionId", "")
    session = session_manager.get(session_id) if session_id else None
    if not session:
        return {"ok": False, "error": "会话不存在"}
    tool_call_id = body.get("toolCallId") or ""
    entry = session.find_tool_call(tool_call_id) if tool_call_id else None
    tool_name = body.get("toolName") or (entry or {}).get("toolName") or ""
    params = body.get("params") or (entry or {}).get("params") or {}
    if not tool_name:
        return {"ok": False, "error": "缺少 toolName 或可定位的 toolCallId"}
    if not session.workspace_root:
        return {"ok": False, "error": "会话未设置工作目录"}
    tools = {t.name: t for t in make_tools(_build_run_context(session))}
    fn = tools.get(tool_name)
    if fn is None:
        return {"ok": False, "error": f"未知工具：{tool_name}"}
    try:
        out = fn.invoke(params) if hasattr(fn, "invoke") else fn(**params)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
    text = str(out)
    session.add_tool_history({
        "toolName": tool_name,
        "params": params,
        "result": {"success": True, "output": text[:4000]},
    })
    return {"ok": True, "toolName": tool_name, "output": text[:4000]}
