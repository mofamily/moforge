"""健康检查接口：始终开放（不受 AUTH_TOKEN 鉴权约束）。

供容器探活 / 负载均衡 / 前端启动时探测后端是否就绪。
"""

from fastapi import APIRouter

from app import __version__

router = APIRouter()


@router.get("/api/health")
def health():
    """返回 ok + 后端版本号。"""
    return {"status": "ok", "version": __version__}
