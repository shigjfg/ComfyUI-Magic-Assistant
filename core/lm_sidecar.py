# -*- coding: utf-8 -*-
"""读写 ComfyUI-LoRA-Manager 的 <模型名>.metadata.json，让两边信息互通。

LM 的约定：sidecar 与 LoRA 同目录，预览图为同目录 <模型名>.<ext>，
模型页标题在 model_name / civitai.model.name，备注在 notes，
触发词在 civitai.trainedWords（字符串数组）。
"""

import json
import os
import re
import tempfile

PREVIEW_EXTS = (
    ".png", ".jpg", ".jpeg", ".webp", ".preview.png", ".preview.jpg",
    ".cover.png", ".cover.jpg",
)
SAFE_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")


def _is_contained(real_path, root):
    """realpath 后判断 path 是否在 root 内（normcase 兼容 Windows 大小写）。"""
    try:
        real = os.path.normcase(os.path.realpath(real_path))
        base = os.path.normcase(os.path.realpath(root))
        return os.path.commonpath([real, base]) == base
    except (ValueError, OSError):
        return False


def _lora_roots():
    """ComfyUI 配置的 LoRA 目录列表（拿不到就返回空）。"""
    try:
        import folder_paths
        roots = folder_paths.get_folder_paths("loras") or []
    except Exception:
        roots = []
    return [os.path.realpath(r) for r in roots if r]


def safe_relative_preview(raw):
    """字符串层校验 sidecar 的 preview_url：只接受相对图片路径，返回规范化的 '/'-分隔路径或 None。

    先于任何文件系统调用执行——拒绝绝对路径、盘符限定（C:..）、网络共享
    （\\\\host 或 //host）、以 / 或 \\ 开头的根路径、".." 父级引用和非图片扩展名，
    避免 os.path.isfile/realpath 在 Windows 上触发对远程 SMB 主机的连接。
    """
    if not isinstance(raw, str):
        return None
    value = raw.strip()
    if not value or "\x00" in value:
        return None
    if value.startswith(("\\\\", "//", "\\", "/")):
        return None
    if len(value) >= 2 and value[1] == ":":
        return None
    parts = value.replace("\\", "/").split("/")
    if any(p in ("", ".", "..") for p in parts):
        return None
    if not value.lower().endswith(SAFE_IMAGE_EXTS):
        return None
    return "/".join(parts)


def relative_preview_for_sidecar(lora_path, preview):
    """把准备写进 sidecar 的本地预览图路径转成相对 LoRA 自己目录的路径；不在 LoRA 目录内则返回 None。"""
    if not preview:
        return None
    try:
        p = os.path.realpath(preview)
        base = os.path.realpath(os.path.dirname(lora_path))
    except OSError:
        return None
    if not _is_contained(p, base):
        return None
    try:
        rel = os.path.relpath(p, base)
    except ValueError:
        return None
    return safe_relative_preview(rel.replace("\\", "/"))


def sidecar_path(lora_path):
    stem = os.path.splitext(os.path.basename(lora_path))[0]
    return os.path.join(os.path.dirname(lora_path), stem + ".metadata.json")


def read(lora_path):
    try:
        with open(sidecar_path(lora_path), "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError, UnicodeError):
        return None


def _civitai(meta):
    value = (meta or {}).get("civitai")
    return value if isinstance(value, dict) else {}


def trigger_words(meta):
    cv = _civitai(meta)
    words = cv.get("trainedWords")
    if words is None:
        words = (meta or {}).get("trainedWords")
    if isinstance(words, list):
        return ", ".join(str(w).strip() for w in words if str(w).strip())
    if isinstance(words, str):
        return words.strip()
    return ""


def title(meta):
    cv = _civitai(meta)
    model = cv.get("model")
    value = (meta or {}).get("model_name")
    if not value and isinstance(model, dict):
        value = model.get("name")
    return str(value or "").strip()


def notes(meta):
    return str((meta or {}).get("notes") or "").strip()


def recommended_weight(meta):
    """读取已持久化的作者推荐权重，返回 (weight|None, source)。"""
    if not isinstance(meta, dict):
        return None, ""
    value = meta.get("recommended_weight")
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None, ""
    if not (0.01 <= num <= 1.0):
        return None, ""
    return round(num, 2), str(meta.get("recommended_weight_source") or "")


def preview_path(lora_path, meta=None):
    """LM 的预览：优先 sidecar.preview_url 指向的本地文件，其次同目录 <名>.<ext>。

    preview_url 只接受位于 LoRA 自己目录或其所属 LoRA 目录内的相对图片路径（先做字符串校验，
    realpath 后再做包含校验），避免被伪造成任意文件读取或 UNC 探测。
    """
    if meta is None:
        meta = read(lora_path)
    raw = (meta or {}).get("preview_url")
    if isinstance(raw, str) and raw.strip():
        candidate = raw.strip()
        low = candidate.lower()
        if not low.startswith(("http://", "https://", "data:")):
            rel = safe_relative_preview(candidate)
            if rel:
                lora_dir = os.path.dirname(os.path.realpath(lora_path))
                joined = os.path.join(lora_dir, rel.replace("/", os.sep))
                real = os.path.realpath(joined)
                roots = [lora_dir] + _lora_roots() if os.path.dirname(lora_path) else _lora_roots()
                if any(_is_contained(real, root) for root in roots) and os.path.isfile(real):
                    return real
    stem = os.path.splitext(lora_path)[0]
    for ext in PREVIEW_EXTS:
        if os.path.isfile(stem + ext):
            return stem + ext
    return None


def info(lora_path):
    meta = read(lora_path)
    if not meta:
        return {}
    cv = _civitai(meta)
    rec_w, rec_src = recommended_weight(meta)
    return {
        "title": title(meta),
        "notes": notes(meta),
        "trigger_words": trigger_words(meta),
        "preview": preview_path(lora_path, meta) or "",
        "base_model": str(meta.get("base_model") or cv.get("baseModel") or "").strip(),
        "civitai_id": cv.get("id"),
        "model_id": cv.get("modelId"),
        "recommended_weight": rec_w,
        "recommended_weight_source": rec_src,
        "recommended_weight_text": str((meta or {}).get("recommended_weight_text") or "").strip(),
        "notes_set": bool((meta or {}).get("notes_set")),
        "trigger_words_set": bool((meta or {}).get("trigger_words_set")),
    }


def write(lora_path, *, title=None, trigger_words=None, preview=None,
          notes=None, civitai=None, sha256=None, recommended_weight=None,
          recommended_weight_source=None, recommended_weight_checked=None,
          recommended_weight_text=None, recommended_weight_ver=None,
          recommended_weight_clear=False, notes_set=None, trigger_words_set=None):
    """合并式写入，保留 LM 侧已有的未知字段；原子替换避免写坏。"""
    path = sidecar_path(lora_path)
    data = read(lora_path) or {}
    stem = os.path.splitext(os.path.basename(lora_path))[0]
    data["file_name"] = stem
    data["file_path"] = lora_path.replace("\\", "/")
    try:
        data["size"] = os.path.getsize(lora_path)
        data["modified"] = os.path.getmtime(lora_path)
    except OSError:
        pass
    if sha256:
        data["sha256"] = sha256
    if title:
        data["model_name"] = title
    if notes is not None:
        data["notes"] = notes
        data["notes_set"] = True
    if notes_set is not None:
        data["notes_set"] = bool(notes_set)
    if preview:
        rel = relative_preview_for_sidecar(lora_path, preview)
        if rel:
            data["preview_url"] = rel
    if recommended_weight_clear:
        data.pop("recommended_weight", None)
    if recommended_weight is not None:
        data["recommended_weight"] = recommended_weight
    if recommended_weight_source is not None:
        data["recommended_weight_source"] = recommended_weight_source or ""
    if recommended_weight_text is not None:
        data["recommended_weight_text"] = recommended_weight_text
    if recommended_weight_ver is not None:
        data["recommended_weight_ver"] = recommended_weight_ver
    if recommended_weight_checked is not None:
        data["recommended_weight_checked"] = bool(recommended_weight_checked)

    if civitai is not None:
        cv = _civitai(data)
        cv.update({k: v for k, v in civitai.items() if not str(k).startswith("_")})
        model = cv.get("model")
        if isinstance(model, dict):
            if title:
                model["name"] = title
            if model.get("tags"):
                data["tags"] = model["tags"]
            if model.get("description"):
                data["modelDescription"] = model["description"]
        if cv.get("baseModel"):
            data["base_model"] = cv["baseModel"]
        data["civitai"] = cv
        data["from_civitai"] = True
        data.setdefault("preview_nsfw_level", 0)

    if trigger_words is not None:
        if isinstance(trigger_words, (list, tuple)):
            words = [str(w).strip() for w in trigger_words if str(w).strip()]
        else:
            words = [w.strip() for w in re.split(r"[,，\n;；]", str(trigger_words)) if w.strip()]
        cv = _civitai(data)
        cv["trainedWords"] = words
        if title:
            model = cv.get("model")
            if not isinstance(model, dict):
                model = {}
            model["name"] = title
            cv["model"] = model
        data["civitai"] = cv
        data["trainedWords"] = words
        data["trigger_words_set"] = True
    if trigger_words_set is not None:
        data["trigger_words_set"] = bool(trigger_words_set)

    data.setdefault("notes", "")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, temp_path = tempfile.mkstemp(prefix=".lm-meta-", suffix=".tmp", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        os.replace(temp_path, path)
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)
    return path
