"""提示词独立加载与版本管理模块。"""

from functools import lru_cache
from pathlib import Path

PROMPT_VERSION = "2.0.0"
PROMPTS_DIR = Path(__file__).resolve().parent
PROMPT_FILES = (
    "system.md",
    "intent.md",
    "recommendation.md",
    "refinement.md",
    "explanation.md",
)


@lru_cache(maxsize=16)
def load_prompt(name: str) -> str:
    """读取单个提示词文件。"""
    filename = name if name.endswith(".md") else f"{name}.md"
    path = PROMPTS_DIR / filename
    return path.read_text(encoding="utf-8").strip()


@lru_cache(maxsize=4)
def build_agent_system_prompt(mode: str = "recommend") -> str:
    """按场景拼接系统提示词，控制长度并保留清晰的模块边界。"""
    sections = [
        load_prompt("system"),
        load_prompt("intent"),
        load_prompt("recommendation"),
    ]
    if mode == "refine":
        sections.append(load_prompt("refinement"))
    sections.append(load_prompt("explanation"))
    return "\n\n---\n\n".join(sections)


def list_prompt_assets() -> list[dict[str, str]]:
    """返回已注册提示词清单及版本，供能力诊断接口展示。"""
    return [
        {
            "name": filename.removesuffix(".md"),
            "version": PROMPT_VERSION,
            "path": f"api/stylist/prompts/{filename}",
        }
        for filename in PROMPT_FILES
        if (PROMPTS_DIR / filename).exists()
    ]
