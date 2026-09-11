"""FastAPI 应用入口：装配 REST 路由 + WebSocket，与现有前端 API 兼容。

运行：
    uvicorn app.main:app --host 127.0.0.1 --port 3001
或直接：
    python -m app.main
"""

from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app import __version__
from app.auth import verify_token
from app.routes import chat, config, health, memory, project, stats, workspaces
from app.session.manager import session_manager
from app.ws.chat_ws import router as ws_router

AUTH_DEPS = [Depends(verify_token)]


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 把运行中的事件循环交给 SessionManager，供 runner 线程安全推送 WS 事件
    session_manager.set_loop(asyncio.get_running_loop())
    yield


app = FastAPI(title="ai-coding-tool-deepagent", version=__version__, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(health.router)  # /api/health 始终开放，不加鉴权
app.include_router(config.router, dependencies=AUTH_DEPS)
app.include_router(workspaces.router, dependencies=AUTH_DEPS)
app.include_router(project.router, dependencies=AUTH_DEPS)
app.include_router(chat.router, dependencies=AUTH_DEPS)
app.include_router(memory.router, dependencies=AUTH_DEPS)
app.include_router(stats.router, dependencies=AUTH_DEPS)
app.include_router(ws_router)  # /ws/chat


# 可选：若存在 TS 前端构建产物，则同源托管 SPA（生产形态）
_DIST = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..",
                 "ai-coding-tool-ts", "packages", "web", "dist")
)
if os.path.isdir(_DIST):
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="spa")


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "3001"))
    uvicorn.run(app, host=host, port=port)
