"""RAG 检索：基于 zvec（阿里开源、local-first 嵌入式向量引擎）的本地语义检索。

设计要点（对齐用户决策矩阵「zvec RAG ✅」）：
- 复用 OpenAI 兼容 embedding 端点（与 Java 端 OpenAICompatibleEmbeddingProvider 同源思路）：
  通义 text-embedding-v3 / Ollama nomic-embed-text；deepseek 无公开 embedding 端点则不启用。
- 索引：遍历工作目录文本文件 → 分块 → 嵌入 → 写入 zvec 集合（持久化在
  <workspace>/.agent/rag.zvec，离线、隐私优先）。
- 检索：把 query 嵌入后在 zvec 中做向量近邻查询，返回 top-k 文本片段。
- 优雅降级：zvec 未安装 / 未建索引 / embedding 失败 时，所有函数安全返回空或错误说明，
  绝不抛出导致整轮对话崩溃；检索结果以「参考知识」形式注入模型上下文（mirror Java 自动注入）。

注意：本模块不主动执行 `pip install zvec`（依赖安装由用户本地完成）。
"""

from __future__ import annotations

import json
import os
import shutil
import traceback
from pathlib import Path
from typing import Any

from app.config import ProviderConfig, resolve_embedding_model

# zvec 为可选依赖：未安装时整模块降级，不影响主对话链路
try:
    import zvec  # type: ignore
    ZVEC_AVAILABLE = True
except Exception:  # noqa: BLE001
    zvec = None  # type: ignore
    ZVEC_AVAILABLE = False

CHUNK_SIZE = 800
CHUNK_OVERLAP = 120
EMBED_BATCH = 32
TEXT_EXT = {
    ".txt", ".md", ".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".go", ".rs", ".c",
    ".cpp", ".h", ".hpp", ".cs", ".rb", ".php", ".vue", ".html", ".css", ".scss",
    ".json", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".sql", ".sh", ".bat", ".ps1",
    ".xml", ".r", ".kt", ".swift", ".scala", ".lua", ".pl",
}
SKIP_DIRS = {".agent", ".git", "node_modules", "__pycache__", ".venv", "dist", "build"}


def _is_text(path: str) -> bool:
    if os.path.splitext(path)[1].lower() not in TEXT_EXT:
        return False
    try:
        with open(path, "rb") as f:
            chunk = f.read(4096)
        chunk.decode("utf-8")
        return True
    except Exception:
        return False


def _chunk_text(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    text = text.replace("\r\n", "\n")
    if not text:
        return []
    if len(text) <= size:
        return [text]
    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + size, len(text))
        chunks.append(text[start:end])
        if end == len(text):
            break
        start = max(end - overlap, start + 1)
    return chunks


def _embed(texts: list[str], provider: ProviderConfig) -> list[list[float]] | None:
    """调用 OpenAI 兼容 embedding 端点。失败返回 None。"""
    model = resolve_embedding_model(provider)
    if not model or not provider.baseURL:
        return None
    try:
        from openai import OpenAI

        client = OpenAI(base_url=provider.baseURL, api_key=provider.apiKey or "x")
        out: list[list[float]] = []
        for i in range(0, len(texts), EMBED_BATCH):
            batch = texts[i : i + EMBED_BATCH]
            resp = client.embeddings.create(model=model, input=batch)
            out.extend([list(d.embedding) for d in resp.data])
        return out
    except Exception:
        return None


def _collection_path(workspace_root: str) -> str:
    return os.path.join(workspace_root, ".agent", "rag.zvec")


def _meta_path(workspace_root: str) -> str:
    return os.path.join(workspace_root, ".agent", "rag.meta.json")


def _schema(dim: int):
    return zvec.CollectionSchema(  # type: ignore[union-attr]
        name="rag",
        vectors=zvec.VectorSchema("embedding", zvec.DataType.VECTOR_FP32, dim),  # type: ignore[union-attr]
        fields=[
            zvec.FieldSchema("content", zvec.DataType.STRING),  # type: ignore[union-attr]
            zvec.FieldSchema("source", zvec.DataType.STRING),  # type: ignore[union-attr]
        ],
    )


def index_workspace(workspace_root: str, provider: ProviderConfig) -> dict[str, Any]:
    """分块 + 嵌入 + 写入 zvec。返回 {ok, indexed, chunks, dim, error}。"""
    if not ZVEC_AVAILABLE:
        return {"ok": False, "error": "zvec 未安装：请在本机执行 `pip install zvec` 后重试"}
    root = Path(workspace_root)
    files: list[str] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for n in filenames:
            p = os.path.join(dirpath, n)
            if os.path.isfile(p) and _is_text(p):
                files.append(p)
    texts: list[str] = []
    metas: list[dict] = []
    for p in files:
        try:
            txt = Path(p).read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        rel = os.path.relpath(p, workspace_root)
        for c in _chunk_text(txt):
            texts.append(c)
            metas.append({"source": rel, "content": c})
    if not texts:
        return {"ok": True, "indexed": 0, "chunks": 0}

    vectors = _embed(texts, provider)
    if vectors is None:
        return {"ok": False, "error": "embedding 失败（检查 provider 的 embedding 模型 / apiKey / 网络）"}
    dim = len(vectors[0])

    path = _collection_path(workspace_root)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(path):
        shutil.rmtree(path)
    try:
        collection = zvec.create_and_open(path=path, schema=_schema(dim))  # type: ignore[union-attr]
        docs = [
            zvec.Doc(  # type: ignore[union-attr]
                id=f"c{i}",
                vectors={"embedding": vectors[i]},
                fields={"content": metas[i]["content"], "source": metas[i]["source"]},
            )
            for i in range(len(texts))
        ]
        collection.insert(docs)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"zvec 写入失败：{type(e).__name__}: {e}"}

    Path(_meta_path(workspace_root)).write_text(
        json.dumps({"dim": dim, "model": resolve_embedding_model(provider)}, ensure_ascii=False),
        encoding="utf-8",
    )
    return {"ok": True, "indexed": len(files), "chunks": len(texts), "dim": dim}


def _open_collection(workspace_root: str):
    path = _collection_path(workspace_root)
    if not os.path.exists(path):
        return None
    meta = {}
    try:
        meta = json.loads(Path(_meta_path(workspace_root)).read_text(encoding="utf-8"))
    except Exception:
        pass
    dim = meta.get("dim")
    if dim:
        try:
            return zvec.create_and_open(path=path, schema=_schema(int(dim)))  # type: ignore[union-attr]
        except Exception:
            pass
    try:
        return zvec.create_and_open(path=path)  # type: ignore[union-attr]
    except Exception:
        return None


def retrieve(workspace_root: str, provider: ProviderConfig, query: str, top_k: int = 5) -> list[dict]:
    """在已建索引中检索 top-k 片段。无索引 / 未安装 / 失败均返回空列表。"""
    if not ZVEC_AVAILABLE:
        return []
    collection = _open_collection(workspace_root)
    if collection is None:
        return []
    qv = _embed([query], provider)
    if not qv:
        return []
    try:
        res = collection.query(zvec.VectorQuery("embedding", vector=qv[0]), topk=top_k)  # type: ignore[union-attr]
    except Exception:
        return []
    out: list[dict] = []
    for r in res or []:
        out.append({
            "content": r.get("content", ""),
            "source": r.get("source", ""),
            "score": r.get("score", 0.0),
        })
    return out
