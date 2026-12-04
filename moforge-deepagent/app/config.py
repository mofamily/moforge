"""应用配置：provider 与全局设置，持久化到 ~/.moforge/config.json。

与 TS 端 packages/web/server/src/routes/config.ts 默认结构保持一致，
使前端 /api/config 读取/写入无需改动。

数据目录三级回退（全量收口 MoForge · 2026-12-03）：
~/.moforge（现名，持有 config.json 优先）→ ~/.mofang（上一代）→ ~/.ai-coding-tool（更早代）。
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from pydantic import BaseModel, Field


def _resolve_data_dir() -> Path:
    """现名优先、旧名回退，确保既有配置/会话不丢（与 TS data-dir.ts 同口径）。"""
    override = os.getenv("MOFORGE_DATA_DIR") or os.getenv("MOFANG_DATA_DIR")
    if override:
        return Path(os.path.expanduser(override)).resolve()
    home = Path.home()
    candidates = [home / ".moforge", home / ".mofang", home / ".ai-coding-tool"]
    holds_data = lambda d: (d / "config.json").exists() or (d / "sessions.db").exists()
    for d in candidates[:2]:
        if d.exists() and holds_data(d):
            return d
    if candidates[2].exists():
        return candidates[2]
    return candidates[0]


CONFIG_DIR = _resolve_data_dir()
CONFIG_PATH = CONFIG_DIR / "config.json"


class ProviderConfig(BaseModel):
    id: str
    name: str
    baseURL: str = ""
    apiKey: str = ""
    model: str = ""
    description: str = ""
    supportsVision: bool = False  # 个性化覆盖：用户可手动标记该 provider 支持多模态
    embeddingModel: str = ""  # 该 provider 的 embedding 模型（RAG 用）；空则取 EMBEDDING_CATALOG 默认


class AppConfig(BaseModel):
    providers: list[ProviderConfig] = Field(default_factory=list)
    activeProvider: str = "deepseek"
    maxTurns: int = 30
    toolTimeout: int = 120
    fontSize: int = 14
    theme: str = "dark"
    contextWindowTurns: int = 50  # 上下文窗口：最近 N 轮原样保留，更早的压缩
    ragEnabled: bool = True  # 是否启用 zvec RAG 自动检索注入
    taskPlanningEnabled: bool = True  # 是否启用任务规划（意图分析→计划→确认门→逐步执行）
    skillsDirs: list[str] = Field(default_factory=list)  # 额外技能源目录（Agent Skills / SKILL.md 父目录）
    memoryAutoWriteback: bool = False  # 跨会话长期记忆自动回写（默认关闭；仅识别显式的「记住…」）
    nativeTaskPlanning: bool = False  # 启用 deepagents 原生任务规划（TodoListMiddleware/write_todos）


DEFAULT_PROVIDERS = [
    ProviderConfig(
        id="deepseek",
        name="DeepSeek",
        baseURL="https://api.deepseek.com/v1",
        apiKey="",
        model="deepseek-chat",
        description="DeepSeek 云端（OpenAI 兼容）",
    ),
    ProviderConfig(
        id="qwen",
        name="通义千问",
        baseURL="https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKey="",
        model="qwen-plus",
        description="阿里通义千问（OpenAI 兼容）",
    ),
    ProviderConfig(
        id="ollama-qwen",
        name="Ollama (本地)",
        baseURL="http://localhost:11434/v1",
        apiKey="ollama",
        model="qwen2.5:latest",
        description="本地 Ollama，隐私优先；需本地已起 Ollama 服务",
    ),
]


def _load_from_file() -> AppConfig:
    if not CONFIG_PATH.exists():
        return AppConfig(providers=list(DEFAULT_PROVIDERS), activeProvider="deepseek")
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        cfg = AppConfig(**data)
    except Exception:
        return AppConfig(providers=list(DEFAULT_PROVIDERS), activeProvider="deepseek")
    # 补齐缺失 provider
    if not cfg.providers:
        cfg.providers = list(DEFAULT_PROVIDERS)
    return cfg


def load_config() -> AppConfig:
    cfg = _load_from_file()
    # 用环境变量兜底填充 apiKey（前端未传时使用）
    env_map = {
        "deepseek": os.getenv("DEEPSEEK_API_KEY", ""),
        "qwen": os.getenv("QWEN_API_KEY", ""),
    }
    for p in cfg.providers:
        if not p.apiKey and env_map.get(p.id):
            p.apiKey = env_map[p.id]
    return cfg


def save_config(cfg: AppConfig) -> AppConfig:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG_PATH.with_suffix(".tmp")
    tmp.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")
    os.replace(tmp, CONFIG_PATH)  # 原子替换
    return cfg


def get_provider(cfg: AppConfig, provider_id: str | None = None) -> ProviderConfig | None:
    pid = provider_id or cfg.activeProvider
    return next((p for p in cfg.providers if p.id == pid), None)


# 模型清单（简单内置，足够前端 /api/config/models 下拉）
MODEL_CATALOG: dict[str, list[dict]] = {
    "deepseek": [
        {"id": "deepseek-chat", "name": "DeepSeek Chat", "isVision": False},
        {"id": "deepseek-reasoner", "name": "DeepSeek Reasoner", "isVision": False},
    ],
    "qwen": [
        {"id": "qwen-plus", "name": "Qwen Plus", "isVision": False},
        {"id": "qwen-max", "name": "Qwen Max", "isVision": True},
        {"id": "qwen2.5-coder-32b", "name": "Qwen2.5 Coder 32B", "isVision": False},
    ],
    "ollama-qwen": [
        {"id": "qwen2.5:latest", "name": "Qwen2.5 (local)", "isVision": False},
        {"id": "qwen2.5-coder:latest", "name": "Qwen2.5 Coder (local)", "isVision": False},
    ],
}


def model_supports_vision(provider_id: str, model: str, explicit: bool = False) -> bool:
    """判断给定 provider+model 是否支持多模态图片输入。

    - explicit=True：信任用户个性化标记（provider.supportsVision），直接放行。
    - 否则查 MODEL_CATALOG：命中且 isVision=True 才认为支持，未命中默认不支持
      （避免把未知模型当成支持多模态而错误地发起图片请求）。
    """
    if explicit:
        return True
    for m in MODEL_CATALOG.get(provider_id, []):
        if m.get("id") == model:
            return bool(m.get("isVision", False))
    return False


def get_local_provider(cfg: AppConfig) -> ProviderConfig | None:
    """挑一个本地模型 provider 用于「超窗历史压缩」（隐私优先，不把历史发给云端）。

    优先 id 含 'ollama' 或 baseURL 含 '11434'（本地 Ollama）；找不到返回 None。
    """
    for p in cfg.providers:
        if "ollama" in p.id.lower() or "11434" in p.baseURL:
            return p
    return None


# 各 provider 默认 embedding 模型（RAG 检索用）。deepseek 无公开 embedding 端点，留空。
EMBEDDING_CATALOG: dict[str, str] = {
    "deepseek": "",
    "qwen": "text-embedding-v3",
    "ollama-qwen": "nomic-embed-text",
}


def resolve_embedding_model(provider: ProviderConfig) -> str:
    """返回该 provider 用于 RAG 的 embedding 模型；未配置则取 EMBEDDING_CATALOG 默认。"""
    if provider.embeddingModel:
        return provider.embeddingModel
    return EMBEDDING_CATALOG.get(provider.id, "")


# 技能（Agent Skills / SKILL.md）源目录解析。
#
# 合并顺序（后者覆盖同名技能，最后加载的优先级最高）：
#   1. 用户显式配置（config.json 的 skillsDirs）—— 与用户个性化 config.json 共存
#   2. 模块自带内置技能目录 <module>/app/agent/skills
#   3. 用户既有 WorkBuddy 技能库 ~/.workbuddy/skills（若已存在则复用，体现"与用户 config.json 共存"）
#
# 每个源目录应是"包含技能子目录的父目录"（每个子目录一个 SKILL.md）。
def resolve_skills_sources(cfg: AppConfig) -> list[str]:
    """返回生效的技能源目录（绝对路径、去重、仅保留存在的目录）。"""
    dirs: list[str] = list(cfg.skillsDirs or [])

    bundled = Path(__file__).resolve().parent / "agent" / "skills"
    if bundled.is_dir():
        dirs.append(str(bundled))

    wb = Path(os.path.expanduser("~/.workbuddy/skills"))
    if wb.is_dir():
        dirs.append(str(wb))

    seen: set[str] = set()
    out: list[str] = []
    for d in dirs:
        dp = os.path.abspath(os.path.expanduser(str(d)))
        if dp not in seen and os.path.isdir(dp):
            seen.add(dp)
            out.append(dp)
    return out
