"""用量统计接口（v1 占位）。

当前版本暂不精确统计 token 成本 / 调用次数，仅返回空数据集，
保证前端「消耗统计」面板不报错；后续版本接入真实计量后再填充。
"""

from fastapi import APIRouter, Query

from app.session.manager import session_manager

router = APIRouter()


@router.get("/api/stats")
def get_stats(session_id: str = Query("")):
    """返回用量统计行（v1 为空，预留扩展）。"""
    return {"rows": []}
