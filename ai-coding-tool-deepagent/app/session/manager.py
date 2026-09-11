"""会话管理：内存会话 + 事件总线 + 中断/信任授权 + workspace 持久化。

设计要点：
- 每个 session 持有一个 asyncio.Queue 订阅集合；runner 线程通过
  asyncio.run_coroutine_threadsafe 把事件推给所有订阅的 WS 连接。
- 中断（HITL）用 concurrent.futures.Future：runner 线程阻塞等待，
  WS 收到 interrupt_result 后在 asyncio 侧 set_result 唤醒。
- workspace 列表持久化到 ~/.ai-coding-tool/workspaces.json。
"""

from __future__ import annotations

import asyncio
import json
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from app.models import ChatMessage, TaskPlanStep, TaskStateSnapshot, TaskSummary

CONFIG_DIR = Path(os.path.expanduser("~/.ai-coding-tool"))
WORKSPACES_PATH = CONFIG_DIR / "workspaces.json"


class WorkspaceInfo(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex)
    name: str = ""
    projectPath: str = ""
    workspaceDir: str = ""
    model: str = ""
    createdAt: int = Field(default_factory=lambda: int(time.time() * 1000))


class Session:
    def __init__(self, session_id: str, loop: asyncio.AbstractEventLoop):
        self.id = session_id
        self.loop = loop
        self.subscribers: set[asyncio.Queue] = set()
        self.messages: list[ChatMessage] = []
        self._msg_lock = threading.Lock()

        self.plan_id: str | None = None
        self.steps: list[TaskPlanStep] = []
        self.plan_steps: list = []  # 规划得到的扁平步骤（planning.FlatStep 列表，供执行编排）
        self.tool_calls: list[dict] = []

        self.interrupts: dict[str, tuple[Any, dict]] = {}
        self.plan_confirm_future: Any = None  # 计划级确认门（Future，阻塞 runner 线程）
        self.cancelled = False
        self.running = False
        self.trust_grants: dict[str, bool] = {}
        self._tool_step: dict[str, Any] = {}  # tool_call_id -> TaskPlanStep
        self.assistant_buffer: list[str] = []  # 本轮助手文本增量累积（用于回写历史）

        # 运行上下文（由 /api/chat/send 设置）
        self.workspace_root: str = ""
        self.project_path: str = ""
        self.provider_id: str = "deepseek"
        self.model: str = ""
        self.base_url: str = ""
        self.api_key: str = ""
        self.max_turns: int = 30
        self.tool_timeout: int = 120
        self.permission_preset: str = "balanced"
        self.supervision: str = "risky-only"

    # ---- 事件总线 ----
    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        self.subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.subscribers.discard(q)

    def publish(self, event: dict) -> None:
        """线程安全：把事件推给所有订阅的 WS 连接。"""
        for q in list(self.subscribers):
            try:
                asyncio.run_coroutine_threadsafe(q.put(event), self.loop)
            except Exception:
                pass

    # ---- 消息历史 ----
    def add_message(self, msg: ChatMessage) -> None:
        with self._msg_lock:
            self.messages.append(msg)

    def get_messages(self) -> list[ChatMessage]:
        with self._msg_lock:
            return list(self.messages)

    # ---- 中断 / HITL ----
    def register_interrupt(self, interrupt_id: str, future: Any, meta: dict) -> None:
        self.interrupts[interrupt_id] = (future, meta)

    def resolve_interrupt(self, interrupt_id: str, result: dict) -> bool:
        item = self.interrupts.pop(interrupt_id, None)
        if not item:
            return False
        future, _ = item
        if not future.done():
            future.set_result(result)
        return True

    def has_pending_interrupt(self) -> bool:
        return len(self.interrupts) > 0

    # ---- 计划级确认门 ----
    def register_plan_confirm(self, future: Any) -> None:
        self.plan_confirm_future = future

    def resolve_plan_confirm(self, approved: bool) -> bool:
        """WS 回传 plan_confirm_result 后唤醒阻塞的 runner 线程。返回是否命中待确认门。"""
        fut = self.plan_confirm_future
        if fut is not None and not fut.done():
            fut.set_result({"approved": bool(approved)})
            self.plan_confirm_future = None
            return True
        self.plan_confirm_future = None
        return False

    # ---- 任务状态 ----
    def get_task_state(self) -> TaskStateSnapshot:
        return TaskStateSnapshot(
            plan={"id": self.plan_id, "sessionId": self.id, "status": "running" if self.running else "completed",
                  "currentStepIndex": len([s for s in self.steps if s.status == "completed"]),
                  "stepsCount": len(self.steps)} if self.plan_id else None,
            steps=self.steps,
            stepsTree=[s.model_dump() for s in self.steps],
            toolCalls=self.tool_calls,
            hasPendingInterrupt=self.has_pending_interrupt(),
            isRunning=self.running,
            simpleTaskDone=not self.running and len(self.steps) == 0,
        )


class SessionManager:
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()
        self._workspaces: list[WorkspaceInfo] = self._load_workspaces()

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    def get_or_create(self, session_id: str) -> Session:
        assert self.loop is not None, "SessionManager.set_loop 必须在应用启动时调用"
        with self._lock:
            if session_id not in self._sessions:
                self._sessions[session_id] = Session(session_id, self.loop)
            return self._sessions[session_id]

    def get(self, session_id: str) -> Session | None:
        return self._sessions.get(session_id)

    def delete(self, session_id: str) -> int:
        with self._lock:
            self._sessions.pop(session_id, None)
        return 1

    # ---- workspace 持久化 ----
    def _load_workspaces(self) -> list[WorkspaceInfo]:
        if not WORKSPACES_PATH.exists():
            return []
        try:
            data = json.loads(WORKSPACES_PATH.read_text(encoding="utf-8"))
            return [WorkspaceInfo(**w) for w in data]
        except Exception:
            return []

    def _save_workspaces(self) -> None:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        tmp = WORKSPACES_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps([w.model_dump() for w in self._workspaces], ensure_ascii=False, indent=2),
                       encoding="utf-8")
        os.replace(tmp, WORKSPACES_PATH)

    def list_workspaces(self) -> list[WorkspaceInfo]:
        return list(self._workspaces)

    def create_workspace(self, info: WorkspaceInfo) -> WorkspaceInfo:
        self._workspaces.append(info)
        self._save_workspaces()
        return info

    def get_workspace(self, wid: str) -> WorkspaceInfo | None:
        return next((w for w in self._workspaces if w.id == wid), None)

    def update_workspace(self, wid: str, patch: dict) -> WorkspaceInfo | None:
        w = self.get_workspace(wid)
        if not w:
            return None
        for k, v in patch.items():
            if k in {"name", "projectPath", "workspaceDir", "model"}:
                setattr(w, k, v)
        self._save_workspaces()
        return w

    def delete_workspace(self, wid: str) -> int:
        before = len(self._workspaces)
        self._workspaces = [w for w in self._workspaces if w.id != wid]
        if len(self._workspaces) != before:
            self._save_workspaces()
            return 1
        return 0


session_manager = SessionManager()
