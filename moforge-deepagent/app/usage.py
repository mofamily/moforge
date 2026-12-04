"""用量统计与成本估算。

设计原则（正确性优先）：
- **真实用量优先**：流式 chunk 携带 usage_metadata 时，以模型回传的真实
  input/output tokens 为准；此时 estimated=False。
- **否则估算**：用 context.estimate_tokens 粗略估算，estimated=True。
  宁可标注为估算，也不伪造精确值。
- **成本不杜撰**：PRICING_USD_PER_MTOK 未收录的模型一律按 0 计（成本未知），
  本地 Ollama 恒为 0。前端展示时可与 estimated 标志一并判断是否可信。
"""

from __future__ import annotations

from dataclasses import dataclass, field

# 每 100 万 token 的单价（USD）：(input, output)。
# 仅收录能确认的模型；未收录 → (0.0, 0.0)，避免给出错误金额。
PRICING_USD_PER_MTOK: dict[str, tuple[float, float]] = {
    "deepseek-chat": (0.27, 1.10),
    "deepseek-reasoner": (0.55, 2.19),
    "qwen-plus": (0.20, 0.60),
    "qwen-max": (1.60, 6.40),
    "qwen2.5-coder-32b": (0.20, 0.60),
    # 本地 Ollama：无费用
    "qwen2.5:latest": (0.0, 0.0),
    "qwen2.5-coder:latest": (0.0, 0.0),
}


def price_of(model: str) -> tuple[float, float]:
    """返回 (input, output) 每百万 token 单价；未收录或本地模型返回 0。"""
    if not model:
        return (0.0, 0.0)
    if model in PRICING_USD_PER_MTOK:
        return PRICING_USD_PER_MTOK[model]
    low = model.lower()
    # 本地 / 私有一律不计成本
    if "ollama" in low or low.startswith("qwen2.5:"):
        return (0.0, 0.0)
    return (0.0, 0.0)


def estimate_cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    """按模型单价估算成本（USD）。未收录模型返回 0.0。"""
    in_price, out_price = price_of(model)
    if in_price == 0.0 and out_price == 0.0:
        return 0.0
    return round(
        (input_tokens / 1_000_000) * in_price + (output_tokens / 1_000_000) * out_price,
        6,
    )


@dataclass
class UsageSnapshot:
    """某一时刻的用量快照（供 /api/stats 与 cost_update 事件使用）。"""

    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    call_count: int = 0
    estimated_cost_usd: float = 0.0
    estimated: bool = True  # True=估算值；False=模型回传的真实 usage

    def to_dict(self) -> dict:
        return {
            "model": self.model,
            "inputTokens": self.input_tokens,
            "outputTokens": self.output_tokens,
            "totalTokens": self.total_tokens,
            "callCount": self.call_count,
            "estimatedCostUsd": self.estimated_cost_usd,
            "estimated": self.estimated,
        }


@dataclass
class UsageAccumulator:
    """按会话累计用量。

    - add()：累加一次调用的用量。real=True 表示数据来自模型回传（更可信）。
    - 一旦收到过真实用量，estimated 置为 False（之后不再退回估算态）。
    """

    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    call_count: int = 0
    estimated: bool = True

    def set_model(self, model: str) -> None:
        if model and model != self.model:
            self.model = model

    def add(self, input_tokens: int = 0, output_tokens: int = 0, real: bool = False) -> None:
        if input_tokens:
            self.input_tokens += int(input_tokens)
        if output_tokens:
            self.output_tokens += int(output_tokens)
        self.call_count += 1
        if real:
            # 收到真实用量即可脱离估算态
            self.estimated = False

    def snapshot(self) -> UsageSnapshot:
        return UsageSnapshot(
            model=self.model,
            input_tokens=self.input_tokens,
            output_tokens=self.output_tokens,
            total_tokens=self.input_tokens + self.output_tokens,
            call_count=self.call_count,
            estimated_cost_usd=estimate_cost_usd(self.model, self.input_tokens, self.output_tokens),
            estimated=self.estimated,
        )
