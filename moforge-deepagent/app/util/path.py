"""路径安全：等价 TS server 的 resolveWithinRoot（F1 路径穿越修复）。

所有文件工具都必须经过这里把"相对/绝对路径"解析到工作目录之内，
越界一律抛 PathTraversalError -> 调用方转成 403。
"""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import unquote


class PathTraversalError(Exception):
    """尝试访问工作目录之外的路径。"""


def resolve_within_root(root: str | os.PathLike, rel_path: str) -> Path:
    """把用户给的路径解析为 root 内的绝对路径。

    - root 自身先规范化。
    - rel_path 支持相对路径或绝对路径；若是绝对路径则要求其落在 root 之内。
    - 解析后做 startswith(root) 二次校验，防止 `..` / 符号链接逃逸。
    """
    root_path = Path(os.path.normpath(os.path.abspath(str(root)))).resolve()
    raw = unquote(str(rel_path)).strip()

    if raw.startswith("~"):
        raw = os.path.expanduser(raw)

    if os.path.isabs(raw):
        candidate = Path(os.path.normpath(raw)).resolve()
    else:
        candidate = (root_path / raw).resolve()

    # 二次校验：candidate 必须等于 root 或位于 root 之下
    if candidate != root_path and root_path not in _parents(candidate):
        raise PathTraversalError(
            f"路径越界：{rel_path} 解析为 {candidate}，不在 {root_path} 之内"
        )
    return candidate


def _parents(p: Path):
    """返回 p 的所有祖先目录（含自身），用于 startswith 判断。"""
    return [p, *p.parents]


def is_within_root(root: str | os.PathLike, target: Path) -> bool:
    root_path = Path(os.path.abspath(str(root))).resolve()
    return target == root_path or root_path in _parents(target)


def resolve_within_any_root(roots: list[str | os.PathLike], rel_path: str) -> Path:
    """在多个候选根目录中，把路径解析到首个"包含它"的根之内。

    用于 read_file 等只读工具：既允许读取工作目录内的文件，也允许读取
    配置化的技能目录（SKILL.md）中的文件——技能目录通常位于工作目录之外。

    - 相对路径：按各根依次尝试 `root/rel`，命中第一个不越界的根即返回。
    - 绝对路径：仅当落在某个根之内才放行，否则继续尝试下一个根。
    - 所有根都越界则抛 PathTraversalError（调用方转成 403）。
    """
    last_err: PathTraversalError | None = None
    for r in roots:
        try:
            return resolve_within_root(r, rel_path)
        except PathTraversalError as e:
            last_err = e
    if last_err is not None:
        raise last_err
    raise PathTraversalError(f"无可用根目录：{rel_path}")
