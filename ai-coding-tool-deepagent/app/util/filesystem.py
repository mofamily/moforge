"""文件系统辅助：目录树 / glob / grep，供工具层调用。

全部接收"已解析的绝对路径"，不做越界判断（越界由 path.resolve_within_root 保证）。
"""

from __future__ import annotations

import os
import re
from pathlib import Path

# 默认忽略的目录/文件（与常见编码项目一致）
DEFAULT_IGNORE_DIRS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv",
    ".idea", ".vscode", "dist", "build", "target", ".workbuddy",
}
MAX_TREE_DEPTH = 4
MAX_GREP_BYTES = 5_000_000  # 单个文件超过 5MB 跳过


def _walk_dir(current: Path, root: Path, depth: int, max_depth: int) -> dict | None:
    """递归构建一个目录节点；超过深度或越界忽略。"""
    if depth > max_depth:
        return None
    node: dict = {
        "path": os.path.relpath(current, root).replace(os.sep, "/"),
        "name": current.name,
        "type": "directory",
        "expanded": False,
        "children": [],
    }
    try:
        entries = sorted(os.scandir(current), key=lambda e: (not e.is_dir(), e.name.lower()))
    except (PermissionError, FileNotFoundError):
        return node
    for e in entries:
        if e.name in DEFAULT_IGNORE_DIRS:
            continue
        if e.is_dir():
            child = _walk_dir(e.path, root, depth + 1, max_depth)
            if child is not None:
                node["children"].append(child)
        else:
            node["children"].append({
                "path": os.path.relpath(e.path, root).replace(os.sep, "/"),
                "name": e.name,
                "type": "file",
            })
    return node


def list_tree(root: Path, rel: str = "", max_depth: int = MAX_TREE_DEPTH) -> list[dict]:
    """返回目录树（有限深度）。顶层返回 root 下的直接子项列表（与前端结构一致）。"""
    base = root if not rel else (root / rel)
    try:
        entries = sorted(os.scandir(base), key=lambda e: (not e.is_dir(), e.name.lower()))
    except (PermissionError, FileNotFoundError):
        return []
    out: list[dict] = []
    for e in entries:
        if e.name in DEFAULT_IGNORE_DIRS:
            continue
        if e.is_dir():
            sub = _walk_dir(e.path, root, 1, max_depth)
            if sub is not None:
                out.append(sub)
        else:
            out.append({
                "path": os.path.relpath(e.path, root).replace(os.sep, "/"),
                "name": e.name,
                "type": "file",
            })
    return out


def glob_files(root: Path, pattern: str, limit: int = 200) -> list[str]:
    """在 root 内按 glob 模式（支持 **）列出文件相对路径。"""
    results: list[str] = []
    for hit in root.glob(pattern):
        if hit.is_file():
            rel = os.path.relpath(hit, root).replace(os.sep, "/")
            results.append(rel)
            if len(results) >= limit:
                break
    return results


def grep_files(root: Path, query: str, glob: str = "**/*", limit: int = 200) -> list[dict]:
    """在 root 内按正则（不区分大小写）检索文件内容，返回匹配行。"""
    try:
        rx = re.compile(query, re.IGNORECASE)
    except re.error:
        rx = re.compile(re.escape(query), re.IGNORECASE)
    matches: list[dict] = []
    for hit in root.glob(glob):
        if not hit.is_file():
            continue
        try:
            size = hit.stat().st_size
        except OSError:
            continue
        if size > MAX_GREP_BYTES:
            continue
        if hit.name in DEFAULT_IGNORE_DIRS:
            continue
        try:
            with hit.open("r", encoding="utf-8", errors="ignore") as fh:
                for i, line in enumerate(fh, 1):
                    if rx.search(line):
                        matches.append({
                            "path": os.path.relpath(hit, root).replace(os.sep, "/"),
                            "line": i,
                            "text": line.rstrip("\n")[:400],
                        })
                        if len(matches) >= limit:
                            return matches
        except (OSError, UnicodeDecodeError):
            continue
    return matches
