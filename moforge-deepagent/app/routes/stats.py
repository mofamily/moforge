"""用量统计接口：基于会话累计的 token 与成本。

数据来源：
- 模型流式回传的真实 usage_metadata（estimated=False）优先；
- 回传缺失时用 context.estimate_tokens 估算（estimated=True）。
成本仅对 app.usage.PRICING_USD_PER_MTOK 收录的模型计算，未收录/本地模型为 0（不杜撰金额）。

GET /api/stats?sessionId=xxx -> {"rows":[...], "totals":{...}}
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.session.manager import session_manager

router = APIRouter()


@router.get("/api/stats")
def get_stats(session_id: str = Query("")):
    """返回用量统计行；sessionId 为空时汇总全部会话。"""
    rows = []
    for sess in session_manager.all_sessions():
        if session_id and sess.id != session_id:
            continue
        snap = sess.usage.snapshot()
        if snap.call_count == 0 and snap.total_tokens == 0:
            continue  # 尚未产生用量，不输出空行
        row = snap.to_dict()
        row["sessionId"] = sess.id
        row["model"] = snap.model or sess.model or ""
        row["projectPath"] = sess.project_path or sess.workspace_root or ""
        rows.append(row)

    totals = {
        "inputTokens": sum(r["inputTokens"] for r in rows),
        "outputTokens": sum(r["outputTokens"] for r in rows),
        "totalTokens": sum(r["totalTokens"] for r in rows),
        "callCount": sum(r["callCount"] for r in rows),
        "estimatedCostUsd": round(sum(r["estimatedCostUsd"] for r in rows), 6),
    }
    return {"rows": rows, "totals": totals}
