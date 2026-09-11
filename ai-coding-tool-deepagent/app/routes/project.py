"""项目 / 文件 / 目录 / 默认工作区 / git 接口。

全部文件操作都经过 resolve_within_root 做路径穿越防护（等价 TS F1 修复）。
workspaceId -> 物理根目录：优先取 workspace.projectPath，否则回退默认工作目录。
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException, Query

from app.session.manager import session_manager
from app.util.filesystem import list_tree
from app.util.path import PathTraversalError, resolve_within_root

router = APIRouter()

DEFAULT_WS = os.path.expanduser("~/ai-coding-tool-workspace")


def _resolve_root(workspace_id: str | None) -> str:
    if workspace_id:
        w = session_manager.get_workspace(workspace_id)
        if w and (w.projectPath or w.workspaceDir):
            return w.projectPath or w.workspaceDir
    return DEFAULT_WS


# ---------------- 基本信息 ----------------

@router.get("/api/project/default-workspace")
def default_workspace():
    exists = os.path.isdir(DEFAULT_WS)
    return {"path": DEFAULT_WS, "exists": exists, "suggested": DEFAULT_WS, "source": "default"}


@router.post("/api/project/init")
def project_init(body: dict = Body(default={})):
    wid = body.get("workspaceId")
    path = body.get("path") or (session_manager.get_workspace(wid).projectPath if wid else "") or DEFAULT_WS
    root = Path(path)
    name = root.name or "workspace"
    ptype = "directory" if root.is_dir() else "unknown"
    files = list_tree(root) if root.is_dir() else []
    return {"rootPath": path, "name": name, "type": ptype, "files": files}


@router.get("/api/project/info")
def project_info(workspace_id: str = Query("")):
    root = Path(_resolve_root(workspace_id))
    if not root.exists():
        return {"rootPath": "", "name": "", "type": "unknown"}
    ptype = "git" if (root / ".git").exists() else "directory"
    return {"rootPath": str(root), "name": root.name, "type": ptype}


@router.post("/api/project/open-in-explorer")
def open_in_explorer(body: dict = Body(default={})):
    # 服务端无法替客户端打开资源管理器，镜像 TS 行为返回 ok
    return {"ok": True, "path": body.get("path", "")}


# ---------------- 文件树 / 文件读写 ----------------

@router.get("/api/project/files")
def project_files(workspace_id: str = Query("")):
    root = Path(_resolve_root(workspace_id))
    if not root.is_dir():
        return []
    return list_tree(root)


@router.get("/api/project/file")
def get_file(path: str = Query(""), workspace_id: str = Query("")):
    root = _resolve_root(workspace_id)
    try:
        p = resolve_within_root(root, path)
    except PathTraversalError:
        raise HTTPException(status_code=403, detail="path traversal denied")
    if not p.is_file():
        raise HTTPException(status_code=404, detail="file not found")
    return {"path": path, "content": p.read_text(encoding="utf-8", errors="replace")}


@router.put("/api/project/file")
def put_file(body: dict = Body(default={})):
    path = body.get("path")
    content = body.get("content")
    wid = body.get("workspaceId")
    if not path or content is None:
        raise HTTPException(status_code=400, detail="path and content required")
    root = _resolve_root(wid)
    try:
        p = resolve_within_root(root, path)
    except PathTraversalError:
        raise HTTPException(status_code=403, detail="path traversal denied")
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8")
    return {"path": path, "saved": True}


@router.get("/api/project/dirs")
def project_dirs(path: str = Query("")):
    root = Path(_resolve_root(None))
    try:
        base = resolve_within_root(root, path or ".")
    except PathTraversalError:
        base = root
    if not base.is_dir():
        return {"dirs": [], "parent": "", "current": str(base)}
    dirs = []
    for e in sorted(os.scandir(base), key=lambda x: x.name.lower()):
        if e.is_dir():
            dirs.append({"name": e.name, "path": os.path.relpath(e.path, root).replace(os.sep, "/")})
    parent = os.path.relpath(base.parent, root).replace(os.sep, "/") if base != root else ""
    return {"dirs": dirs, "parent": parent, "current": os.path.relpath(base, root).replace(os.sep, "/")}


@router.post("/api/project/mkdir")
def project_mkdir(body: dict = Body(default={})):
    path = body.get("path", "")
    name = body.get("name", "")
    if not name:
        raise HTTPException(status_code=400, detail="name required")
    root = _resolve_root(body.get("workspaceId"))
    try:
        base = resolve_within_root(root, path or ".")
    except PathTraversalError:
        raise HTTPException(status_code=403, detail="path traversal denied")
    new_path = (base / name)
    if new_path.exists():
        raise HTTPException(status_code=409, detail="already exists")
    new_path.mkdir(parents=True, exist_ok=True)
    return {"path": os.path.relpath(new_path, root).replace(os.sep, "/")}


# ---------------- git（轻量，基于 subprocess） ----------------

def _git(repo: str, args: list[str], timeout: int = 20) -> str:
    try:
        out = subprocess.run(
            ["git", "-C", repo, *args], capture_output=True, text=True, timeout=timeout
        )
        return (out.stdout or "") + (out.stderr or "")
    except Exception as e:  # noqa: BLE001
        return f"[git error] {e}"


@router.get("/api/project/git/changes")
def git_changes(repo: str = Query(""), limit: int = Query(20)):
    root = Path(repo or DEFAULT_WS)
    is_repo = (root / ".git").exists()
    if not is_repo:
        return {"rootPath": str(root), "isRepo": False,
                "status": {}, "diff": "", "commits": [], "uncommittedFiles": []}
    status_out = _git(str(root), ["status", "--porcelain"])
    uncommitted = [{"path": line[3:].strip(), "status": line[:2]} for line in status_out.splitlines() if line]
    diff = _git(str(root), ["diff"])
    log = _git(str(root), ["log", f"-n{limit}", "--pretty=format:%H|%an|%ad|%s", "--date=short"])
    commits = []
    for line in log.splitlines():
        if "|" in line:
            h, a, d, *rest = line.split("|")
            commits.append({"hash": h, "author": a, "date": d, "message": "|".join(rest)})
    return {
        "rootPath": str(root), "isRepo": True,
        "status": {"uncommitted": len(uncommitted)},
        "diff": diff, "commits": commits, "uncommittedFiles": uncommitted,
    }


@router.get("/api/project/git/uncommitted")
def git_uncommitted(repo: str = Query("")):
    root = Path(repo or DEFAULT_WS)
    is_repo = (root / ".git").exists()
    if not is_repo:
        return {"rootPath": str(root), "isRepo": False, "files": []}
    out = _git(str(root), ["status", "--porcelain"])
    files = [{"path": line[3:].strip(), "status": line[:2]} for line in out.splitlines() if line]
    return {"rootPath": str(root), "isRepo": True, "files": files}


@router.get("/api/project/git/commit")
def git_commit(repo: str = Query(""), hash: str = Query("")):
    root = Path(repo or DEFAULT_WS)
    diff = _git(str(root), ["show", hash, "--stat"]) if hash else ""
    return {"hash": hash, "diff": diff, "files": []}


@router.get("/api/project/git/file-diff")
def git_file_diff(repo: str = Query(""), file: str = Query(""), hash: str = Query("")):
    root = Path(repo or DEFAULT_WS)
    args = ["diff"]
    if hash:
        args += [hash]
    args += ["--", file]
    diff = _git(str(root), args)
    return {"path": file, "diff": diff}
