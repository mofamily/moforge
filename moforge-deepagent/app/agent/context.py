"""上下文管理：复刻用户设计的「50 轮窗口」策略，对前端协议透明。

策略（config.contextWindowTurns 可配，默认 50）：
- 最近 N 轮对话原样保留，直接喂给模型（保真）。
- 超过 N 轮的更早历史，压缩为一条摘要后注入：
  - 优先用本地模型（Ollama）压缩，符合「隐私优先、历史不送云端」；
  - 本地模型不可用时降级为抽取式摘要（保留首尾），并在 context_hint 标注。
- 当前用户消息（含多模态图片）始终作为首条输入追加在最后。

deepagents 的原生 memory/summary 不接管上下文裁剪，这里完全自行管理，
以便阈值是配置项、行为可解释，并向前端下发 context_hint / context_usage。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.config import get_local_provider, load_config
from app.models import ChatMessage


def estimate_tokens(text: str) -> int:
    """粗略 token 估算（中文约 1.5 token/字，英文约 4 字/token，取折中 //3）。"""
    if not text:
        return 0
    return max(1, len(text) // 3)


@dataclass
class ContextUsage:
    history_tokens: int = 0
    context_tokens: int = 0
    total_tokens: int = 0
    retained_turns: int = 0
    compressed_turns: int = 0
    topics: list[str] = field(default_factory=list)
    compressed_by_local_model: bool = False


def group_into_turns(messages: list[ChatMessage]) -> list[list[ChatMessage]]:
    """把扁平消息列表按 user 消息切分为「轮次」（一轮 = 一个 user + 其后若干 assistant/tool）。"""
    turns: list[list[ChatMessage]] = []
    current: list[ChatMessage] = []
    for m in messages:
        if m.role == "user" and current:
            turns.append(current)
            current = []
        current.append(m)
    if current:
        turns.append(current)
    return turns


def _extractive_summary(text: str, head: int = 1500, tail: int = 600) -> str:
    text = text.strip()
    if len(text) <= head + tail:
        return text
    return text[:head] + "\n…（中间省略）…\n" + text[-tail:]


def _summarize_old_turns(old_turns: list[list[ChatMessage]], current_question: str) -> tuple[str, bool]:
    """压缩超窗历史。返回 (摘要文本, 是否用本地模型完成)。"""
    flat = [m for turn in old_turns for m in turn if m.content]
    text = "\n".join(f"[{m.role}] {m.content}" for m in flat)
    if not text.strip():
        return "", False

    cfg = load_config()
    local = get_local_provider(cfg)
    if local:
        try:
            from langchain_openai import ChatOpenAI

            llm = ChatOpenAI(
                model=local.model or "qwen2.5:latest",
                base_url=local.baseURL,
                api_key=local.apiKey or "ollama",
                temperature=0,
                max_retries=1,
            )
            prompt = (
                "请把以下较早的对话历史压缩为简洁摘要，保留与用户当前问题"
                f"「{current_question}」可能相关的关键事实、已做的决策、未完成事项；"
                "无关闲聊可丢弃。用中文要点列表输出。\n\n历史：\n" + text
            )
            resp = llm.invoke(prompt)
            summary = (getattr(resp, "content", "") or "").strip()
            if summary:
                return summary, True
        except Exception:
            pass
    # 降级：抽取式
    return _extractive_summary(text), False


def build_input_messages(
    prior_turns: list[list[ChatMessage]],
    current_text: str,
    current_images: list[str] | None,
    window: int,
    current_question: str,
) -> tuple[list[dict[str, Any]], ContextUsage]:
    """构建发给模型的 messages 列表，并返回上下文用量统计。

    - prior_turns：当前消息之前的全部历史轮次（不含当前用户消息）。
    - 最近 window 轮原样；更早的压缩为一条摘要注入在最前。
    """
    usage = ContextUsage()
    input_msgs: list[dict[str, Any]] = []

    if window and window > 0:
        recent_turns = prior_turns[-window:]
        old_turns = prior_turns[:-window]
    else:
        recent_turns = prior_turns
        old_turns = []

    usage.retained_turns = len(recent_turns)
    usage.compressed_turns = len(old_turns)

    if old_turns:
        digest, by_local = _summarize_old_turns(old_turns, current_question)
        usage.compressed_by_local_model = by_local
        if digest:
            input_msgs.append({
                "role": "user",
                "content": f"[历史对话压缩摘要（前 {len(old_turns)} 轮，"
                           f"{'本地模型' if by_local else '抽取式'}压缩）]\n{digest}",
            })

    for turn in recent_turns:
        for m in turn:
            if m.content:
                input_msgs.append({"role": m.role, "content": m.content})

    # 当前用户消息：多模态时拼 image_url 块
    if current_images:
        content: Any = [{"type": "text", "text": current_text}]
        for url in current_images:
            content.append({"type": "image_url", "image_url": {"url": url, "detail": "auto"}})
    else:
        content = current_text
    input_msgs.append({"role": "user", "content": content})

    # 用量估算
    history_text = "\n".join(
        m.get("content") if isinstance(m.get("content"), str) else str(m.get("content"))
        for m in input_msgs
    )
    usage.history_tokens = estimate_tokens(history_text)
    usage.total_tokens = usage.history_tokens + usage.context_tokens
    return input_msgs, usage
