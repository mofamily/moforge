"""Agent 工具层：文件读写 / 目录树 / glob / grep / shell 执行。

所有写操作都限定在 ctx.workspace_root 内（路径穿越防护，等价 TS F1 修复）。
敏感操作按 permission_preset 触发人工确认（HITL）：工具内部阻塞等待
WS 客户端回传 interrupt_result，再继续或拒绝。
"""

from __future__ import annotations

import concurrent.futures
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from langchain_core.tools import tool

from app.models import ev_file_changed, ev_interrupt, new_interrupt_id
from app.util.filesystem import grep_files as _grep, glob_files as _glob, list_tree as _list_tree
from app.util.path import PathTraversalError, resolve_within_any_root, resolve_within_root
from app.agent import rag as _rag
from app.config import resolve_embedding_model, ProviderConfig

# 权限预设 -> 需要确认的 risk 等级
REQUIRES_APPROVAL: dict[str, set[str]] = {
    "autonomous": set(),
    "balanced": {"dangerous"},
    "cautious": {"risky", "dangerous"},
    "strict": {"safe", "risky", "dangerous"},
}

# 工具 -> 默认 risk
TOOL_RISK: dict[str, str] = {
    "read_file": "safe",
    "list_dir": "safe",
    "glob_files": "safe",
    "grep_files": "safe",
    "write_file": "risky",
    "edit_file": "risky",
    "run_command": "dangerous",
    "index_workspace": "safe",
    "retrieve_context": "safe",
    "write_todos": "safe",  # deepagents 原生规划工具（nativeTaskPlanning 开启后才出现）
}


@dataclass
class RunContext:
    session: Any
    workspace_root: str
    permission_preset: str = "balanced"
    tool_timeout: int = 120
    trust_grants: dict[str, bool] = field(default_factory=dict)
    skills_dirs: list[str] = field(default_factory=list)  # 技能源目录（允许 read_file 越工作目录读取 SKILL.md）

    def request_approval(self, tool_name: str, params: Any, risk: str) -> dict:
        """阻塞等待人工确认；返回 InterruptResponse 风格 dict。"""
        if risk not in REQUIRES_APPROVAL.get(self.permission_preset, set()):
            return {"approved": True}
        if self.trust_grants.get(tool_name):
            return {"approved": True}

        interrupt_id = new_interrupt_id()
        future: concurrent.futures.Future = concurrent.futures.Future()
        self.session.register_interrupt(interrupt_id, future, {"tool": tool_name, "risk": risk})

        msg = f"工具 {tool_name} 拟执行，参数：{_truncate(str(params), 600)}"
        self.session.publish(
            ev_interrupt(
                interruptId=interrupt_id, kind="confirm",
                title=f"确认执行 {tool_name}？", message=msg,
                riskLevel=risk, impact=_risk_impact(risk), allowRemember=True,
            )
        )
        try:
            result = future.result(timeout=self.tool_timeout)
        except concurrent.futures.TimeoutError:
            result = {"approved": False, "reason": "等待确认超时"}
        return result


def _risk_impact(risk: str) -> str:
    return {
        "safe": "只读操作",
        "risky": "将修改工作目录内的文件",
        "dangerous": "将执行 shell 命令 / 删除文件",
    }.get(risk, "未知影响")


def _truncate(s: str, n: int) -> str:
    return s if len(s) <= n else s[:n] + " …(截断)"


def make_tools(ctx: RunContext) -> list:
    root = Path(ctx.workspace_root)

    @tool
    def read_file(path: str) -> str:
        """读取工作目录内某个文件的内容。path 为相对工作目录的路径，或配置化技能目录内的绝对路径。

        注：技能（SKILL.md）目录通常在工作目录之外，read_file 额外允许读取这些目录，
        以便模型按 Skills 渐进式披露读取完整技能说明；写操作仍严格限定在工作目录内。
        """
        try:
            p = resolve_within_any_root([str(root), *ctx.skills_dirs], path)
        except PathTraversalError as e:
            return f"[拒绝] 路径越界：{e}"
        if not p.is_file():
            return f"[错误] 文件不存在：{path}"
        try:
            return p.read_text(encoding="utf-8", errors="replace")
        except Exception as e:  # noqa: BLE001
            return f"[错误] 读取失败：{e}"

    @tool
    def write_file(path: str, content: str) -> str:
        """在工作目录内创建/覆盖写入文件。path 为相对路径。"""
        try:
            p = resolve_within_root(root, path)
        except PathTraversalError as e:
            return f"[拒绝] 路径越界：{e}"
        ap = ctx.request_approval("write_file", {"path": path}, "risky")
        if not ap.get("approved"):
            return f"[已拒绝] 写文件未获授权：{ap.get('reason', '')}"
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            old = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""
            p.write_text(content, encoding="utf-8")
            ctx.session.publish(
                ev_file_changed(path, "create" if not old else "modify",
                               old_content=old, new_content=content,
                               additions=content.count("\n") + 1)
            )
            return f"[成功] 已写入 {path}（{len(content)} 字符）"
        except Exception as e:  # noqa: BLE001
            return f"[错误] 写入失败：{e}"

    @tool
    def edit_file(path: str, old_string: str, new_string: str) -> str:
        """精确替换文件中的一段文本。用于小幅修改，避免整文件重写。"""
        try:
            p = resolve_within_root(root, path)
        except PathTraversalError as e:
            return f"[拒绝] 路径越界：{e}"
        if not p.is_file():
            return f"[错误] 文件不存在：{path}"
        ap = ctx.request_approval("edit_file", {"path": path}, "risky")
        if not ap.get("approved"):
            return f"[已拒绝] 编辑未获授权：{ap.get('reason', '')}"
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
            if old_string not in text:
                return f"[错误] 未在原文件中找到 old_string，无法替换"
            new_text = text.replace(old_string, new_string, 1)
            p.write_text(new_text, encoding="utf-8")
            ctx.session.publish(
                ev_file_changed(path, "modify", old_content=text, new_content=new_text,
                               diff=f"- {_truncate(old_string,120)}\n+ {_truncate(new_string,120)}")
            )
            return f"[成功] 已修改 {path}"
        except Exception as e:  # noqa: BLE001
            return f"[错误] 编辑失败：{e}"

    @tool
    def list_dir(path: str = ".") -> str:
        """列出目录结构（有限深度）。path 默认工作目录根，支持子目录。"""
        try:
            base = resolve_within_root(root, path)
        except PathTraversalError as e:
            return f"[拒绝] 路径越界：{e}"
        if not base.is_dir():
            return f"[错误] 不是目录：{path}"
        tree = _list_tree(root, path)
        lines = [_fmt_node(n, 0) for n in tree]
        return "\n".join(lines) if lines else "(空目录)"

    @tool
    def glob_files(pattern: str) -> str:
        """按 glob 模式列出文件，例如 '**/*.py' 或 'src/**/*.ts'。"""
        try:
            hits = _glob(root, pattern)
        except Exception as e:  # noqa: BLE001
            return f"[错误] glob 失败：{e}"
        return "\n".join(hits) if hits else "(无匹配)"

    @tool
    def grep_files(query: str, glob: str = "**/*") -> str:
        """在工作目录内按正则检索文件内容，返回匹配行（路径:行号:内容）。"""
        try:
            matches = _grep(root, query, glob, limit=100)
        except Exception as e:  # noqa: BLE001
            return f"[错误] grep 失败：{e}"
        if not matches:
            return "(无匹配)"
        return "\n".join(f"{m['path']}:{m['line']}: {m['text']}" for m in matches)

    @tool
    def run_command(command: str) -> str:
        """在工作目录内执行一条 shell 命令，返回 stdout/stderr（带超时）。"""
        ap = ctx.request_approval("run_command", {"command": command}, "dangerous")
        if not ap.get("approved"):
            return f"[已拒绝] 命令执行未获授权：{ap.get('reason', '')}"
        try:
            proc = subprocess.run(
                command, shell=True, cwd=str(root),
                capture_output=True, text=True, timeout=ctx.tool_timeout,
            )
            out = (proc.stdout or "") + (proc.stderr or "")
            return _truncate(out, 8000) or "(无输出)"
        except subprocess.TimeoutExpired:
            return f"[错误] 命令超时（>{ctx.tool_timeout}s）"
        except Exception as e:  # noqa: BLE001
            return f"[错误] 命令执行失败：{e}"

    def _embed_provider() -> ProviderConfig | None:
        # 复用本轮对话实际使用的 provider（session 已记录），保证 embedding 与对话同源
        s = ctx.session
        if not s.base_url:
            return None
        p = ProviderConfig(id=s.provider_id, name="", baseURL=s.base_url,
                           apiKey=s.api_key, model=s.model)
        p.embeddingModel = resolve_embedding_model(p)
        if not p.embeddingModel:
            return None
        return p

    @tool
    def index_workspace() -> str:
        """为当前工作目录建立/重建 RAG 向量索引（分块 + 嵌入 + zvec 持久化），供 retrieve_context 检索。

        首次使用或代码库大改后建议调用；索引保存在 <工作目录>/.agent/rag.zvec（本地、离线）。
        """
        ep = _embed_provider()
        if ep is None or not ep.embeddingModel:
            return "[RAG] 未配置可用的 embedding 模型（deepseek 无公开 embedding；请在设置里选通义/本地 Ollama 并填 API Key）"
        res = _rag.index_workspace(str(root), ep)
        if not res.get("ok"):
            return f"[RAG] 索引失败：{res.get('error')}"
        return f"[RAG] 已索引 {res.get('indexed')} 个文件、{res.get('chunks')} 个分块（dim={res.get('dim')}）"

    @tool
    def retrieve_context(query: str) -> str:
        """在已建立的 RAG 索引中检索与 query 最相关的代码/文档片段（top-5）。

        若返回「未检索到」，请先调用 index_workspace 建立索引（也可由后端在每轮自动注入召回内容）。
        """
        ep = _embed_provider()
        if ep is None or not ep.embeddingModel:
            return "[RAG] 未配置可用的 embedding 模型，无法检索"
        hits = _rag.retrieve(str(root), ep, query, top_k=5)
        if not hits:
            return "[RAG] 未检索到相关内容（请先 index_workspace，或 zvec 未安装）"
        parts = [f"[{h['source']} | score={h['score']:.3f}]\n{h['content']}" for h in hits]
        return "\n\n---\n\n".join(parts)

    return [read_file, write_file, edit_file, list_dir, glob_files, grep_files, run_command,
            index_workspace, retrieve_context]


def _fmt_node(node: dict, depth: int) -> str:
    indent = "  " * depth
    if node.get("type") == "directory":
        children = node.get("children", [])
        head = f"{indent}{node['name']}/"
        sub = [_fmt_node(c, depth + 1) for c in children]
        return "\n".join([head, *sub])
    return f"{indent}{node['name']}"
