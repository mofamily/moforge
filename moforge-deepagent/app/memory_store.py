"""长期记忆存储：以 AGENTS.md 为持久层（对齐 deepagents memory 的文件式记忆）。

格式约定（Anthropic Agent Skills / AGENTS.md 风格）：
- `## ` 一级分组（category），例如「## 用户偏好」「## 项目约定」
- `- ` 条目（entry），每行一条记忆

设计原则：
- **解析宽容**：不强行改用户的 AGENTS.md 结构；没有分组也能解析（category=""）。
- **写入保守**：append 时若分组不存在则自动补一个 `## ` 标题，不破坏既有内容。
- **删除留痕**：clear 前自动写 .bak 备份，避免误删后无法恢复。
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
from pathlib import Path

_MODULE_ROOT = Path(__file__).resolve().parents[1]
AGENTS_MD = _MODULE_ROOT / "AGENTS.md"

DEFAULT_CATEGORY = "长期记忆"

_HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s+(.*\S)\s*$")
_BULLET_RE = re.compile(r"^\s*[-*+]\s+(.*\S)\s*$")


def agents_path() -> Path:
    """返回 AGENTS.md 的绝对路径（可通过环境变量覆盖，便于测试）。"""
    override = os.getenv("AGENTS_MD_PATH", "").strip()
    return Path(override) if override else AGENTS_MD


def entry_id(category: str, content: str) -> str:
    """稳定 id：同一 (分组, 内容) 反复解析得到同一 id，便于前端做 key。"""
    raw = f"{category}||{content}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]


def read_text() -> str:
    p = agents_path()
    if not p.exists():
        return ""
    try:
        return p.read_text(encoding="utf-8")
    except Exception:
        return ""


def list_entries() -> list[dict]:
    """把 AGENTS.md 解析为条目列表：[{id, category, content, line}]。"""
    text = read_text()
    if not text.strip():
        return []
    entries: list[dict] = []
    category = ""
    for i, line in enumerate(text.splitlines(), start=1):
        mh = _HEADING_RE.match(line)
        if mh:
            category = mh.group(1).strip()
            continue
        mb = _BULLET_RE.match(line)
        if mb:
            content = mb.group(1).strip()
            if not content:
                continue
            entries.append({
                "id": entry_id(category, content),
                "category": category,
                "content": content,
                "line": i,
            })
    return entries


def append_entry(content: str, category: str = DEFAULT_CATEGORY) -> dict:
    """追加一条记忆；分组不存在时自动补标题。返回写入的条目。"""
    content = (content or "").strip()
    if not content:
        raise ValueError("记忆内容不能为空")
    category = (category or DEFAULT_CATEGORY).strip() or DEFAULT_CATEGORY

    p = agents_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    text = p.read_text(encoding="utf-8") if p.exists() else ""

    lines = text.splitlines()
    # 去除末尾空行，便于定位分组尾部
    while lines and not lines[-1].strip():
        lines.pop()

    # 找目标分组的起止行
    start = None
    end = len(lines)
    for i, line in enumerate(lines):
        mh = _HEADING_RE.match(line)
        if not mh:
            continue
        if start is None and mh.group(1).strip() == category:
            start = i
        elif start is not None:
            end = i  # 下一个同级或更高级标题 = 本分组结束
            break

    bullet = f"- {content}"
    if start is None:
        # 分组不存在：追加标题 + 条目
        if lines and lines[-1].strip():
            lines.append("")
        lines.append(f"## {category}")
        lines.append(bullet)
    else:
        # 插到分组末尾（end 之前）
        lines.insert(end, bullet)

    out = "\n".join(lines)
    if not out.endswith("\n"):
        out += "\n"
    p.write_text(out, encoding="utf-8")
    return {"id": entry_id(category, content), "category": category, "content": content}


def clear_entries(backup: bool = True) -> int:
    """清空所有记忆条目（保留分组标题）；默认先写 .bak 备份。返回删除条数。"""
    p = agents_path()
    if not p.exists():
        return 0
    text = p.read_text(encoding="utf-8")
    lines = text.splitlines()

    kept: list[str] = []
    removed = 0
    for line in lines:
        if _BULLET_RE.match(line):
            removed += 1
            continue
        kept.append(line)

    if removed == 0:
        return 0
    if backup:
        try:
            shutil.copyfile(p, p.with_suffix(p.suffix + ".bak"))
        except Exception:
            pass
    out = "\n".join(kept)
    if out.strip() and not out.endswith("\n"):
        out += "\n"
    p.write_text(out, encoding="utf-8")
    return removed


# ---------------- 跨会话自动回写（保守、可关闭） ----------------

# 仅当用户在对话里显式表达"记住"时才回写，避免把普通对话噪声写进长期记忆。
REMEMBER_PATTERNS = [
    re.compile(r"^\s*(?:请)?记住[：:]\s*(.+)$", re.MULTILINE),
    re.compile(r"^\s*(?:以后|今后|下次)(?:都)?(?:请)?(.+)$", re.MULTILINE),
    re.compile(r"^\s*记住(?!.*[：:])\s*(.{4,})$", re.MULTILINE),
]


def extract_remember(text: str) -> list[str]:
    """从用户消息里抽取显式要求记住的内容；没有则返回空列表。"""
    if not text:
        return []
    out: list[str] = []
    for pat in REMEMBER_PATTERNS:
        for m in pat.finditer(text):
            v = (m.group(1) or "").strip()
            if len(v) >= 2:
                out.append(v)
    # 去重保序
    seen: set[str] = set()
    uniq = []
    for v in out:
        if v not in seen:
            seen.add(v)
            uniq.append(v)
    return uniq


def maybe_writeback(user_message: str, category: str = DEFAULT_CATEGORY) -> list[dict]:
    """若用户显式要求记住，则回写 AGENTS.md。返回实际写入的条目（可能为空）。"""
    facts = [f for f in extract_remember(user_message) if len(f) <= 500]
    written = []
    existing = {e["content"] for e in list_entries()}
    for f in facts:
        if f in existing:
            continue  # 已有相同记忆，不重复写
        try:
            written.append(append_entry(f, category))
        except Exception:
            continue
    return written
