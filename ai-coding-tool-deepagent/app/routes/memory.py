"""记忆接口（v1 以 AGENTS.md 文件为持久记忆，暂无 DB 条目）。

GET /profile -> {entries:[]}
GET /profile/export -> 返回全局 AGENTS.md 内容
POST /profile/import -> 用传入 json 文本覆盖 AGENTS.md
DELETE /profile -> 清空前置（v1 仅返回成功）
"""

from __future__ import annotations

import os

from fastapi import APIRouter, Body

AGENTS_MD = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "AGENTS.md")
)

router = APIRouter()


@router.get("/api/memory/profile")
def get_profile():
    return {"entries": []}


@router.get("/api/memory/profile/export")
def export_profile():
    content = ""
    if os.path.exists(AGENTS_MD):
        content = open(AGENTS_MD, encoding="utf-8").read()
    return {"success": True, "content": content}


@router.post("/api/memory/profile/import")
def import_profile(body: dict = Body(default={})):
    content = body.get("json", "")
    try:
        with open(AGENTS_MD, "w", encoding="utf-8") as f:
            f.write(content if isinstance(content, str) else str(content))
        return {"success": True}
    except Exception as e:  # noqa: BLE001
        from fastapi import HTTPException

        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/api/memory/profile")
def delete_profile():
    return {"success": True}
