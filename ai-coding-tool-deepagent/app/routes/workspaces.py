"""工作区（workspace）CRUD 接口。

工作区模型（WorkspaceInfo）映射到前端「项目目录 / 工作目录」概念：
- projectPath：被加载的项目根目录（agent 工作区根，文件工具限定在此之内）。
- workspaceDir：agent 在该项目内的专属工作子目录（默认等同 projectPath）。

元数据持久化到 ~/.ai-coding-tool/workspaces.json（SessionManager 原子落盘）。
"""

from __future__ import annotations

from fastapi import APIRouter, Body, HTTPException

from app.session.manager import WorkspaceInfo, session_manager

router = APIRouter()


@router.get("/api/workspaces")
def list_workspaces():
    """列出全部已持久化的工作区。"""
    return session_manager.list_workspaces()


@router.post("/api/workspaces")
def create_workspace(body: dict = Body(default={})):
    """新建一个工作区（projectPath / workspaceDir 默认取传入路径，缺省回退空串）。"""
    info = WorkspaceInfo(
        name=body.get("name", "未命名工作区"),
        projectPath=body.get("projectPath", "") or "",
        workspaceDir=body.get("workspaceDir", "") or body.get("projectPath", "") or "",
        model=body.get("model", "") or "",
    )
    return session_manager.create_workspace(info)


@router.post("/api/workspaces/open")
def open_workspace(body: dict = Body(default={})):
    """打开一个工作区：若路径已存在则复用并更新名称/模型，否则新建。

    返回体带 reused 标记，便于前端区分「复用了已有配置」还是「新建了条目」。
    """
    path = body.get("path", "") or ""
    # 先按 projectPath / workspaceDir 查找已有
    existing = next((w for w in session_manager.list_workspaces()
                    if w.projectPath == path or w.workspaceDir == path), None)
    if existing:
        if body.get("name"):
            existing.name = body["name"]
        if body.get("model"):
            existing.model = body["model"]
        session_manager.update_workspace(existing.id, {"name": existing.name, "model": existing.model})
        return {**existing.model_dump(), "reused": True}
    info = WorkspaceInfo(
        name=body.get("name", path.rsplit("/", 1)[-1] or "未命名工作区"),
        projectPath=path, workspaceDir=path, model=body.get("model", "") or "",
    )
    created = session_manager.create_workspace(info)
    return {**created.model_dump(), "reused": False}


@router.get("/api/workspaces/{wid}")
def get_workspace(wid: str):
    """获取单个工作区详情，不存在则 404。"""
    w = session_manager.get_workspace(wid)
    if not w:
        raise HTTPException(status_code=404, detail="workspace not found")
    return w


@router.put("/api/workspaces/{wid}")
def update_workspace(wid: str, body: dict = Body(default={})):
    """局部更新工作区字段（名称 / 模型 / 目录等），不存在则 404。"""
    w = session_manager.update_workspace(wid, body)
    if not w:
        raise HTTPException(status_code=404, detail="workspace not found")
    return w


@router.delete("/api/workspaces/{wid}")
def delete_workspace(wid: str):
    """删除一个工作区配置（仅元数据，不删物理目录）。"""
    count = session_manager.delete_workspace(wid)
    return {"status": "deleted", "count": count}
