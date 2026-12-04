"""集成验证：skills 真实加载 + read_file 可读取技能目录外的 SKILL.md。

不发起网络请求（用 dummy ChatOpenAI 仅做图构建）。
"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import load_config, resolve_skills_sources  # noqa: E402
from app.agent.engine import _build_skills_middleware  # noqa: E402
from app.agent.tools import RunContext, make_tools  # noqa: E402


def test_skills_sources_and_loading():
    cfg = load_config()
    dirs = resolve_skills_sources(cfg)
    print("技能源目录:")
    for d in dirs:
        print("  -", d)
    assert dirs, "未解析出任何技能源目录"

    fallback = tempfile.mkdtemp(prefix="fb_")
    mw = _build_skills_middleware(dirs, fallback)
    assert mw is not None, "技能中间件未构建"
    upd = mw.before_agent({}, None, None)
    names = [m["name"] for m in upd["skills_metadata"]]
    print("已加载技能数:", len(names))
    print("内置技能是否加载:", "codebase-orientation" in names, "safe-git-workflow" in names)
    assert "codebase-orientation" in names
    assert "safe-git-workflow" in names
    # 至少一个技能带绝对 path（用于 read_file 验证）
    skill_path = upd["skills_metadata"][0]["path"]
    print("示例技能 path:", skill_path)
    assert Path(skill_path).is_absolute()
    return names, skill_path


def test_read_file_can_read_skill_outside_workspace(names, skill_path):
    class _FS:
        workspace_root = tempfile.mkdtemp(prefix="ws_")
        provider_id = "deepseek"
        model = "deepseek-chat"
        base_url = ""
        api_key = ""
        trust_grants = {}

        def publish(self, *a, **k):
            return None

        def register_interrupt(self, *a, **k):
            return None

    ctx = RunContext(
        session=_FS(), workspace_root=_FS.workspace_root, skills_dirs=list(names) and [Path(skill_path).parent.parent]
    )
    # 用真实的 dirs（含技能父目录）让 read_file 能解析
    ctx.skills_dirs = [str(Path(skill_path).parent.parent)]
    tools = make_tools(ctx)
    read_file = next(t for t in tools if t.name == "read_file")
    out = read_file.invoke({"path": skill_path})
    print("read_file(技能) 长度:", len(out))
    assert len(out) > 0 and "SKILL" in out or "name:" in out, "read_file 未读到技能正文"
    # 反向验证：工作目录外的非技能路径仍被拒绝
    rejected = read_file.invoke({"path": "C:/Windows/System32/drivers/etc/hosts"})
    print("越界拒绝示例:", rejected[:40])
    assert "拒绝" in rejected


if __name__ == "__main__":
    n, p = test_skills_sources_and_loading()
    test_read_file_can_read_skill_outside_workspace(n, p)
    print("\nALL OK")
