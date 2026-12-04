"""记忆接口：以 AGENTS.md 为持久层（v2 实装，不再返回空列表）。

GET    /api/memory/profile        -> {entries:[{id,category,content,line}]}（解析 AGENTS.md）
POST   /api/memory/profile/entry  -> 追加一条记忆（body: {content, category?}）
DELETE /api/memory/profile        -> 清空条目（自动 .bak 备份），返回删除条数
GET    /api/memory/profile/export -> 返回 AGENTS.md 原文
POST   /api/memory/profile/import -> 用传入内容覆盖 AGENTS.md
"""

from __future__ import annotations

from fastapi import APIRouter, Body, HTTPException

from app import memory_store

router = APIRouter()


@router.get("/api/memory/profile")
def get_profile():
    """返回真实记忆条目（解析 AGENTS.md 的分组与条目）。"""
    try:
        return {"entries": memory_store.list_entries()}
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"读取记忆失败：{e}")


@router.post("/api/memory/profile/entry")
def add_entry(body: dict = Body(default={})):
    """追加一条长期记忆。分组不存在时自动创建。"""
    content = (body.get("content") or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="content required")
    try:
        entry = memory_store.append_entry(content, body.get("category") or memory_store.DEFAULT_CATEGORY)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"写入记忆失败：{e}")
    return {"success": True, "entry": entry}


@router.delete("/api/memory/profile")
def delete_profile():
    """清空记忆条目（保留分组标题），并先写 AGENTS.md.bak 备份。"""
    try:
        removed = memory_store.clear_entries(backup=True)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"清空记忆失败：{e}")
    return {"success": True, "removed": removed}


@router.get("/api/memory/profile/export")
def export_profile():
    return {"success": True, "content": memory_store.read_text()}


@router.post("/api/memory/profile/import")
def import_profile(body: dict = Body(default={})):
    content = body.get("json", "")
    text = content if isinstance(content, str) else str(content)
    try:
        p = memory_store.agents_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        return {"success": True}
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"导入失败：{e}")
