"""任务规划模块：意图分析 + 计划生成 + 确认策略 + 步骤聚焦 prompt。

忠实复刻 TS core 的 planning 设计（IntentAnalyzer → TaskPlanner → executePlan）：
- IntentAnalyzer：LLM 抽取结构化意图（goal/scope/complexity/requiresPlan），
  LLM 不可用时回退关键词规则，保证总有可用意图。
- TaskPlanner：LLM 把意图拆成有序、可嵌套步骤（带安全等级/复杂度/依赖），
  失败时回退为单步计划。
- 风险词汇对齐 deepagent 自身体系：TS 的 caution→risky、danger→dangerous、
  safe→safe（与 tools.TOOL_RISK / REQUIRES_APPROVAL 一致）。
- confirmation_policy：按 permission_preset 决定哪些步骤需要「计划级确认门」
  （mirror REQUIRES_APPROVAL；计划门覆盖 risky/dangerous 步骤，步骤内的
  写/运行审批仍走工具级 HITL interrupt，不重复确认）。

所有 LLM 调用失败安全：离线/无 baseURL/解析失败 → 走关键词或单步兜底，
绝不因规划失败而中断主流程。
"""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from app.config import ProviderConfig


# ---------------- 数据结构 ----------------

@dataclass
class TaskIntent:
    goal: str
    scope_files: list[str] = field(default_factory=list)
    operations: list[str] = field(default_factory=list)
    risk_level: str = "medium"        # low / medium / high
    constraints: list[str] = field(default_factory=list)
    missing_info: list[str] = field(default_factory=list)
    complexity: str = "moderate"      # simple / moderate / complex
    requires_plan: bool = False


@dataclass
class FlatStep:
    index: int                        # 全局扁平序号（从 1 开始）
    description: str
    safety: str = "safe"              # safe / risky / dangerous
    complexity: int = 3               # 1-10
    dependencies: list[int] = field(default_factory=list)
    depth: int = 0
    parent_index: int | None = None
    path: str = ""


@dataclass
class TaskPlan:
    id: str
    steps: list[FlatStep]
    total_complexity: int = 0
    estimated_duration: str = ""
    reasoning: str = ""


# ---------------- LLM 调用（失败安全） ----------------

def _call_llm_text(provider: ProviderConfig, prompt: str) -> str:
    """用 OpenAI 兼容端点流式调用 LLM，返回拼接文本；无 baseURL 或异常时抛错。"""
    if not provider.baseURL:
        raise RuntimeError("provider 无 baseURL，无法发起规划 LLM 调用")
    from langchain_openai import ChatOpenAI

    llm = ChatOpenAI(
        model=provider.model or "deepseek-chat",
        base_url=provider.baseURL,
        api_key=provider.apiKey or "x",
        temperature=0,
        max_retries=2,
    )
    content = ""
    for chunk in llm.stream([{"role": "user", "content": prompt}]):
        c = getattr(chunk, "content", None)
        if isinstance(c, str):
            content += c
    return content


def _extract_json_object(text: str) -> dict | None:
    m = re.search(r"\{[\s\S]*\}", text)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None


def _extract_json_array(text: str) -> list | None:
    m = re.search(r"\[[\s\S]*\]", text)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None


# ---------------- 意图分析器 ----------------

# "改变世界"的动作词 → 启发式推断需要规划
_WORLD_CHANGING = {"write", "delete", "run", "install", "build", "modify", "create", "refactor"}


class IntentAnalyzer:
    """将用户自然语言请求解析为结构化任务意图（TaskIntent）。"""

    def __init__(self, provider: ProviderConfig):
        self.provider = provider

    def analyze(self, message: str, context_messages: list[dict] | None = None) -> TaskIntent:
        context_text = self._format_context(context_messages)
        prompt = self._build_extract_prompt(message, context_text)
        try:
            content = _call_llm_text(self.provider, prompt)
            parsed = _extract_json_object(content)
            if parsed:
                operations = parsed.get("scope", {}).get("operations", []) or []
                if isinstance(operations, str):
                    operations = [operations]
                complexity = self._normalize_complexity(parsed.get("complexity"))
                raw_requires = parsed.get("requiresPlan")
                requires_plan = (
                    bool(raw_requires)
                    if isinstance(raw_requires, bool)
                    else self._infer_requires_plan(operations, complexity)
                )
                return TaskIntent(
                    goal=parsed.get("goal") or message,
                    scope_files=parsed.get("scope", {}).get("files", []) or [],
                    operations=operations,
                    risk_level=parsed.get("scope", {}).get("riskLevel") or "medium",
                    constraints=parsed.get("constraints", []) or [],
                    missing_info=parsed.get("missingInfo", []) or [],
                    complexity=complexity,
                    requires_plan=requires_plan,
                )
        except Exception:
            pass
        return self._fallback_intent(message)

    # ---- 辅助 ----

    @staticmethod
    def _format_context(context_messages: list[dict] | None) -> str:
        if not context_messages:
            return "无"
        rows = []
        for m in context_messages:
            role = m.get("role")
            if role not in ("user", "assistant"):
                continue
            c = m.get("content")
            if isinstance(c, str):
                rows.append(f"{role}: {c[:200]}")
        return "\n".join(rows[-4:]) if rows else "无"

    @staticmethod
    def _normalize_complexity(c: str) -> str:
        lower = (c or "").lower()
        if "simple" in lower or "简单" in lower:
            return "simple"
        if "complex" in lower or "复杂" in lower:
            return "complex"
        return "moderate"

    @staticmethod
    def _infer_requires_plan(operations: list[str], complexity: str | None = None) -> bool:
        c = (complexity or "").lower()
        if c == "complex":
            return True
        if c == "simple":
            return False
        return any(op.lower() in _WORLD_CHANGING for op in operations)

    @staticmethod
    def _build_extract_prompt(message: str, context_text: str) -> str:
        return (
            "分析以下用户请求，按JSON格式输出（仅输出JSON，不要其他内容）:\n"
            "{\n"
            '  "goal": "一句话描述目标",\n'
            '  "scope": {\n'
            '    "files": ["涉及的文件路径"],\n'
            '    "operations": ["操作类型: read/write/delete/search/run/install"],\n'
            '    "riskLevel": "low/medium/high"\n'
            "  },\n"
            '  "complexity": "simple/moderate/complex（任务复杂度，simple=单步可直接完成；moderate=几步；complex=多步需规划）",\n'
            '  "requiresPlan": true/false（是否复杂到需要先拆成多步计划再执行；单步能搞定的简单任务填 false）,\n'
            '  "constraints": ["约束条件"],\n'
            '  "missingInfo": ["缺少的信息，用户未明确提供"]\n'
            "}\n\n"
            f"历史上下文:\n{context_text}\n\n"
            f"用户请求: {message}"
        )

    @staticmethod
    def _fallback_intent(message: str) -> TaskIntent:
        operations: list[str] = []
        lower = message.lower()
        if any(k in lower for k in ["创建", "新建", "生成", "create", "new", "write"]):
            operations.append("write")
        if any(k in lower for k in ["读取", "查看", "read", "cat", "show"]):
            operations.append("read")
        if any(k in lower for k in ["删除", "移除", "delete", "remove", "rm"]):
            operations.append("delete")
        if any(k in lower for k in ["运行", "执行", "启动", "run", "start", "build"]):
            operations.append("run")
        if any(k in lower for k in ["搜索", "查找", "find", "search", "grep"]):
            operations.append("search")

        if not operations:
            operations = ["read", "write"]  # 无识别动作时兜底赋予读+写，避免意图过空
        risk_level = "high" if "delete" in operations else "medium"
        requires = IntentAnalyzer._infer_requires_plan(operations)
        return TaskIntent(
            goal=message,
            scope_files=[],
            operations=operations,
            risk_level=risk_level,
            constraints=[],
            missing_info=[],
            complexity="moderate" if requires else "simple",
            requires_plan=requires,
        )


# ---------------- 任务规划器 ----------------

class TaskPlanner:
    """将任务意图分解为有序、可执行的步骤计划（TaskPlan）。"""

    def __init__(self, provider: ProviderConfig):
        self.provider = provider

    def plan(self, intent: TaskIntent) -> TaskPlan:
        prompt = self._build_plan_prompt(intent)
        try:
            content = _call_llm_text(self.provider, prompt)
            parsed = _extract_json_array(content)
            if parsed:
                steps = self._flatten_steps(parsed)
                if steps:
                    return TaskPlan(
                        id=uuid.uuid4().hex,
                        steps=steps,
                        total_complexity=sum(s.complexity for s in steps),
                        estimated_duration=f"{len(steps) * 5}s",
                        reasoning="",
                    )
        except Exception:
            pass
        return self._fallback_plan(intent)

    # ---- 安全/复杂度归一 ----

    @staticmethod
    def _normalize_safety(s: str) -> str:
        """把 LLM 输出的风险词归一为 deepagent 内部三档：safe / risky / dangerous。

        对齐 TS core 的 safe/caution/danger → deepagent 的 safe/risky/dangerous，
        并与 tools.TOOL_RISK / REQUIRES_APPROVAL 保持一致。
        """
        lower = (s or "").lower()
        if "danger" in lower or "危险" in lower:
            return "dangerous"
        if "caution" in lower or "注意" in lower or "risky" in lower or "write" in lower or "modify" in lower:
            return "risky"
        return "safe"

    @staticmethod
    def _normalize_complexity_int(c: Any) -> int:
        try:
            v = int(c)
        except (TypeError, ValueError):
            v = 3
        return max(1, min(v, 10))  # 缺省 3，夹取至 [1,10]

    def _flatten_steps(self, parsed: list) -> list[FlatStep]:
        """递归展开嵌套步骤（subSteps/children/steps），分配扁平 index + depth/path。"""
        all_steps: list[FlatStep] = []
        counter = 0

        def walk(items: list, depth: int, parent_path: str, parent_index: int | None):
            nonlocal counter
            for i, item in enumerate(items or []):
                counter += 1
                path = f"{parent_path}.{i + 1}" if parent_path else f"{i + 1}"
                all_steps.append(FlatStep(
                    index=counter,
                    description=item.get("description") or f"步骤 {counter}",
                    safety=self._normalize_safety(item.get("safety") or item.get("safetyLevel")),
                    complexity=self._normalize_complexity_int(item.get("complexity")),
                    dependencies=[int(d) for d in (item.get("dependencies") or []) if str(d).isdigit()],
                    depth=depth,
                    parent_index=parent_index,
                    path=path,
                ))
                children = item.get("subSteps") or item.get("children") or item.get("steps")
                if isinstance(children, list) and children:
                    walk(children, depth + 1, path, counter)

        walk(parsed, 0, "", None)
        return all_steps

    @staticmethod
    def _build_plan_prompt(intent: TaskIntent) -> str:
        constraints = ", ".join(intent.constraints) if intent.constraints else "无"
        return (
            "将以下任务分解为有序执行步骤（支持多级嵌套拆分）。每个步骤包含:\n"
            '- description: 步骤描述（中文）\n'
            '- 安全等级: "safe"(只读操作/搜索), "caution"(写文件/执行脚本), "danger"(删除文件/系统操作)\n'
            "- complexity: 预估子步骤数(1-10)\n"
            "- dependencies: 依赖的步骤序号列表(从1开始)，无依赖则为空数组\n"
            '- subSteps（可选）: 若该步骤可继续细分为子步骤，给出嵌套数组（结构与顶层步骤一致，可再嵌套 subSteps）\n\n'
            f"任务目标: {intent.goal}\n"
            f"约束条件: {constraints}\n\n"
            "以JSON输出（仅输出JSON数组）:\n"
            "[{\n"
            '  "index": 1,\n'
            '  "description": "步骤描述",\n'
            '  "safety": "safe/caution/danger",\n'
            '  "complexity": 3,\n'
            '  "dependencies": [],\n'
            '  "subSteps": []\n'
            "}]"
        )

    def _fallback_plan(self, intent: TaskIntent) -> TaskPlan:
        """LLM 不可用时的兜底计划：把意图直接作为单步执行。"""
        safety = (
            "dangerous" if intent.risk_level == "high"
            else "risky" if intent.risk_level == "medium"
            else "safe"
        )
        return TaskPlan(
            id=uuid.uuid4().hex,
            steps=[FlatStep(
                index=1,
                description=f"执行: {intent.goal[:100]}",
                safety=safety,
                complexity=3,
                dependencies=[],
                depth=0,
                parent_index=None,
                path="1",
            )],
            total_complexity=3,
            estimated_duration="5s",
            reasoning="",
        )


# ---------------- 复杂度枚举映射 ----------------

def complexity_to_enum(c: int) -> str:
    """把规划器给出的 1-10 复杂度映射为前端 TaskPlanStep.complexity 枚举。

    前端契约（@ai-tool/core TaskPlanStep）要求
    complexity ∈ {"simple", "moderate", "complex"}，而规划器内部用 1-10 整数表示，
    这里做收口映射，避免下发 "3" 这类非法枚举值。
    """
    if c <= 3:
        return "simple"
    if c <= 7:
        return "moderate"
    return "complex"


# ---------------- 确认策略 ----------------

# 计划级确认门：哪些 risk 等级需要用户确认（mirror tools.REQUIRES_APPROVAL）
_PLAN_CONFIRM_RISK: dict[str, set[str]] = {
    "autonomous": set(),
    "balanced": {"dangerous"},
    "cautious": {"risky", "dangerous"},
    "strict": {"safe", "risky", "dangerous"},
}

_RISK_REASON = {
    "safe": "只读操作",
    "risky": "将修改工作目录内的文件",
    "dangerous": "将执行 shell 命令 / 删除文件",
}


def confirmation_policy(steps: list[FlatStep], permission_preset: str = "balanced") -> list[dict]:
    """返回需要计划级确认的步骤清单：[{index, title, reason}]。"""
    require = _PLAN_CONFIRM_RISK.get(permission_preset, _PLAN_CONFIRM_RISK["balanced"])
    pending: list[dict] = []
    for s in steps:
        if s.safety in require:
            pending.append({
                "index": s.index,
                "title": s.description[:80],
                "reason": _RISK_REASON.get(s.safety, "需确认"),
            })
    return pending


# ---------------- 步骤聚焦 prompt ----------------

def build_step_prompt(
    intent: TaskIntent,
    steps: list[FlatStep],
    idx: int,
    prior_summary: str = "",
) -> str:
    """为单个计划步骤构造聚焦执行 prompt（自包含，携带整体计划与已完成步骤结果）。"""
    plan_lines = [f"{s.index}. [{s.safety}] {s.description}" for s in steps]
    plan_text = "\n".join(plan_lines)
    target = steps[idx]
    head = (
        "你正在按既定计划逐步执行一个编程任务。请只执行下面标出的【当前步骤】，"
        "不要跳跃或提前做后续步骤；完成后用中文简要说明这一步做了什么、结果如何。\n\n"
        f"整体目标: {intent.goal}\n"
        f"约束条件: {', '.join(intent.constraints) if intent.constraints else '无'}\n\n"
        "完整计划:\n"
        f"{plan_text}\n"
    )
    if prior_summary:
        head += f"\n已完成步骤的结果摘要:\n{prior_summary}\n"
    head += (
        f"\n【当前步骤 {target.index}】（安全等级 {target.safety}）:\n{target.description}\n\n"
        "现在开始执行这一步。"
    )
    return head
