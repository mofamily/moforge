"""配置 REST 接口：读写全局 AppConfig，并提供模型下拉清单。

与 TS 端 packages/web/server/src/routes/config.ts 保持路径与字段一致，
使前端设置面板（/api/config 读写）无需改动。

端点：
- GET  /api/config        -> 返回当前 AppConfig
- PUT  /api/config        -> 局部更新 AppConfig（provider 全量替换，其余字段可选）
- GET  /api/config/models -> 返回指定 provider 的可选模型清单（供前端下拉）
"""

from __future__ import annotations

from fastapi import APIRouter, Body

from app.config import MODEL_CATALOG, AppConfig, ProviderConfig, load_config, save_config

router = APIRouter()


@router.get("/api/config")
def get_config() -> AppConfig:
    """返回当前全局配置（含 providers / 开关 / 上下文窗口等）。"""
    return load_config()


@router.put("/api/config")
def put_config(patch: dict = Body(default={})) -> AppConfig:
    """局部更新全局配置并原子落盘到 ~/.ai-coding-tool/config.json。

    - providers 字段若提供则整体替换（前端以 workspace:* 形式下发完整列表）。
    - 其余白名单字段（activeProvider / maxTurns / toolTimeout / fontSize / theme /
      contextWindowTurns / ragEnabled / skillsDirs）按需更新。
    """
    cfg = load_config()
    if "providers" in patch and isinstance(patch["providers"], list):
        cfg.providers = [ProviderConfig(**p) for p in patch["providers"]]
    for key in ("activeProvider", "maxTurns", "toolTimeout", "fontSize", "theme",
                "contextWindowTurns", "ragEnabled", "skillsDirs"):
        if key in patch:
            setattr(cfg, key, patch[key])
    return save_config(cfg)


@router.get("/api/config/models")
def get_models(provider_id: str = ""):
    """返回指定 provider（默认当前 activeProvider）的可选模型清单，供前端下拉。"""
    pid = provider_id or load_config().activeProvider
    return {"models": MODEL_CATALOG.get(pid, [])}
