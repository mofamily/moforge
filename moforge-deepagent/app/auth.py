"""可选的 HTTP/WS 鉴权（默认关闭）。

仅当环境变量 AUTH_TOKEN 被设置时启用：/api/health 始终开放；
其余 /api/** 需 Authorization: Bearer <token> 或 ?token=<token>。
WS 升级阶段由 chat_ws 自行校验。
"""

from __future__ import annotations

import os

from fastapi import HTTPException, Request

AUTH_TOKEN = os.getenv("AUTH_TOKEN", "")


def verify_token(request: Request) -> None:
    if not AUTH_TOKEN:
        return
    auth = request.headers.get("Authorization", "")
    token = auth[7:] if auth.startswith("Bearer ") else request.query_params.get("token")
    if token != AUTH_TOKEN:
        raise HTTPException(status_code=401, detail="unauthorized")
