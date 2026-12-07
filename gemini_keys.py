import os
import re
import time
from typing import Mapping


def _split_key_values(raw: str) -> list[str]:
    out: list[str] = []
    for part in re.split(r"[\r\n,;]+", str(raw or "")):
        cleaned = part.strip().strip('"').strip("'").strip()
        if cleaned:
            out.append(cleaned)
    return out


def collect_gemini_api_keys(environ: Mapping[str, str] | None = None) -> list[str]:
    """Collect deduplicated Gemini API keys in priority order from environment variables."""
    env = os.environ if environ is None else environ
    candidates: list[str] = []

    for base_name in ("GEMINI_API_KEY", "GEMINI_API_KEYS"):
        raw = env.get(base_name, "")
        if raw:
            candidates.extend(_split_key_values(raw))

    numbered: list[tuple[int, str]] = []
    for k, v in env.items():
        m = re.fullmatch(r"GEMINI_API_KEY_(\d+)", str(k))
        if m and v:
            numbered.append((int(m.group(1)), v))
    numbered.sort(key=lambda item: item[0])
    for _, v in numbered:
        candidates.extend(_split_key_values(v))

    deduped: list[str] = []
    seen: set[str] = set()
    for key in candidates:
        if key not in seen:
            seen.add(key)
            deduped.append(key)
    return deduped


def is_auth_or_key_error(code: int, err_txt: str = "") -> bool:
    """Return True when HTTP status/body indicates an invalid, revoked, or unauthorized API key."""
    if code in (401, 403):
        return True
    if code == 400:
        low = str(err_txt or "").lower()
        return any(
            tok in low
            for tok in ("api key", "api_key", "api-key", "key not valid", "api_key_invalid")
        )
    return False


class GeminiKeyRing:
    """Tracks multiple Gemini API keys and rotates cleanly on auth or quota failures."""

    def __init__(self, keys: list[str] | str | None = None) -> None:
        if keys is None:
            raw_list: list[str] = []
        elif isinstance(keys, str):
            raw_list = _split_key_values(keys)
        else:
            raw_list = []
            for item in keys:
                raw_list.extend(_split_key_values(str(item or "")))

        deduped: list[str] = []
        seen: set[str] = set()
        for k in raw_list:
            if k not in seen:
                seen.add(k)
                deduped.append(k)

        self.keys: list[str] = deduped
        self.bad_auth: set[int] = set()
        self.exhausted_models: dict[int, set[str]] = {}
        self.cooldown_until: dict[tuple[int, str], float] = {}
        self.preferred_idx: int = 0

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> "GeminiKeyRing":
        return cls(collect_gemini_api_keys(environ))

    @classmethod
    def coerce(cls, value: "GeminiKeyRing | list[str] | str | None") -> "GeminiKeyRing":
        if isinstance(value, GeminiKeyRing):
            return value
        return cls(value)

    def __len__(self) -> int:
        return len(self.keys)

    def __bool__(self) -> bool:
        return bool(self.keys)

    def has_usable_keys(self) -> bool:
        return any(i not in self.bad_auth for i in range(len(self.keys)))

    def all_auth_failed(self) -> bool:
        return bool(self.keys) and not self.has_usable_keys()

    def label(self, idx: int) -> str:
        return f"key #{idx + 1}/{len(self.keys)}"

    def key_at(self, idx: int) -> str:
        return self.keys[idx]

    def has_key_for_model(self, model: str) -> bool:
        return bool(self.iter_candidate_indices(model))

    def iter_candidate_indices(self, model: str) -> list[int]:
        n = len(self.keys)
        if n == 0:
            return []
        now = time.monotonic()
        start = self.preferred_idx % n
        ordered = [(start + offset) % n for offset in range(n)]
        ready: list[int] = []
        cooling: list[tuple[float, int]] = []
        for idx in ordered:
            if idx in self.bad_auth:
                continue
            if model in self.exhausted_models.get(idx, ()):
                continue
            until = self.cooldown_until.get((idx, model), 0.0)
            if until <= now:
                ready.append(idx)
            else:
                cooling.append((until, idx))
        cooling.sort(key=lambda item: item[0])
        return ready + [idx for _, idx in cooling]

    def _advance_from(self, idx: int) -> None:
        if self.keys:
            self.preferred_idx = (idx + 1) % len(self.keys)

    def mark_success(self, idx: int, model: str) -> None:
        self.cooldown_until.pop((idx, model), None)
        self.preferred_idx = idx

    def mark_auth_failed(self, idx: int) -> None:
        self.bad_auth.add(idx)
        self._advance_from(idx)

    def mark_model_exhausted(self, idx: int, model: str) -> bool:
        """Mark model daily-exhausted for key idx. Returns True if ALL usable keys exhausted model."""
        self.exhausted_models.setdefault(idx, set()).add(model)
        self._advance_from(idx)
        return not self.has_key_for_model(model)

    def mark_cooldown(self, idx: int, model: str, wait_seconds: float) -> None:
        self.cooldown_until[(idx, model)] = time.monotonic() + max(0.0, float(wait_seconds))
        self._advance_from(idx)

    def sync_quota_state(self, quota_state: dict) -> None:
        """Reset daily exhausted flags if new fallback keys were added since last run today."""
        n = len(self.keys)
        if n == 0 or not isinstance(quota_state, dict):
            return
        prev = quota_state.get("key_count")
        baseline = int(prev) if prev is not None else 1
        if n > baseline:
            quota_state["exhausted"] = {}
        quota_state["key_count"] = n
