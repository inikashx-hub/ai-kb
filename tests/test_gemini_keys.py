import io
import json
import unittest
import urllib.error
from unittest import mock

import distill
import gemini_keys
import precache
import semantic


def _make_http_error(code: int, body_obj: dict | str, headers: dict | None = None) -> urllib.error.HTTPError:
    raw = body_obj if isinstance(body_obj, str) else json.dumps(body_obj)
    return urllib.error.HTTPError(
        url="https://generativelanguage.googleapis.com/v1beta/models/test",
        code=code,
        msg="Error",
        hdrs=headers or {},
        fp=io.BytesIO(raw.encode("utf-8")),
    )


class GeminiKeysCollectionTests(unittest.TestCase):
    def test_collects_comma_newline_and_numbered_secrets_deduped(self):
        env = {
            "GEMINI_API_KEY": ' "AIzaPrimary1", AIzaSecondary2 \n AIzaPrimary1 ',
            "GEMINI_API_KEYS": "AIzaExtra3;AIzaSecondary2",
            "GEMINI_API_KEY_1": "AIzaFirstOne",
            "GEMINI_API_KEY_2": "AIzaFourth4",
            "GEMINI_API_KEY_10": "AIzaTenth10",
            "GEMINI_API_KEY_3": "",
        }
        self.assertEqual(
            gemini_keys.collect_gemini_api_keys(env),
            ["AIzaPrimary1", "AIzaSecondary2", "AIzaExtra3", "AIzaFirstOne", "AIzaFourth4", "AIzaTenth10"],
        )

    def test_sync_quota_state_unblocks_models_when_new_keys_added(self):
        ring = gemini_keys.GeminiKeyRing(["k1", "k2"])
        qstate = {"pacific_date": "2026-12-07", "counts": {"gemini-4-hydrogen": 20}, "exhausted": {"gemini-4-hydrogen": True}}
        ring.sync_quota_state(qstate)
        self.assertEqual(qstate["exhausted"], {})
        self.assertEqual(qstate["key_count"], 2)

        # Same key count preserves exhausted state
        qstate["exhausted"]["gemini-4-hydrogen"] = True
        ring.sync_quota_state(qstate)
        self.assertTrue(qstate["exhausted"].get("gemini-4-hydrogen"))


class GeminiRotationIntegrationTests(unittest.TestCase):
    def test_precache_rotates_on_daily_429_and_403_without_downgrading_model(self):
        ring = gemini_keys.GeminiKeyRing(["bad-auth-key", "rpd-key", "healthy-key"])
        seen_keys: list[str] = []
        qstate = {"pacific_date": "2026-12-07", "counts": {}, "exhausted": {}}
        disabled: set[str] = set()
        last_ts: dict[str, float] = {}
        api_state = {"auth_failed": False}

        class FakeResp:
            def __init__(self, payload: dict):
                self._raw = json.dumps(payload).encode("utf-8")

            def read(self) -> bytes:
                return self._raw

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

        def fake_urlopen(req, timeout=0):
            key = req.headers.get("X-goog-api-key") or req.headers.get("x-goog-api-key")
            seen_keys.append(key)
            if key == "bad-auth-key":
                raise _make_http_error(403, {"error": {"message": "API key expired"}})
            if key == "rpd-key":
                raise _make_http_error(
                    429,
                    {"error": {"message": "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel"}},
                )
            return FakeResp({
                "candidates": [
                    {"finishReason": "STOP", "content": {"parts": [{"text": "Grounded answer from key 3"}]}}
                ]
            })

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            txt, tag = precache.call_gemini_text(
                prompt="Test prompt",
                system_instruction="Sys",
                model_specs=[("gemini-4-hydrogen", "HIGH"), ("gemini-3.8-flash", "MEDIUM")],
                api_key=ring,
                quota_state=qstate,
                disabled_models=disabled,
                last_call_ts=last_ts,
                api_state=api_state,
            )

        self.assertEqual(txt, "Grounded answer from key 3")
        self.assertEqual(tag, "gemini-4-hydrogen:high")
        self.assertEqual(seen_keys, ["bad-auth-key", "rpd-key", "healthy-key"])
        self.assertFalse(api_state["auth_failed"])
        self.assertFalse(qstate["exhausted"].get("gemini-4-hydrogen", False))

    def test_distill_rotates_to_second_key_on_429_before_fallback_model(self):
        ring = gemini_keys.GeminiKeyRing(["key-1-rpd", "key-2-ok"])
        seen_calls: list[tuple[str, str]] = []
        qstate = {"pacific_date": "2026-12-07", "counts": {}, "exhausted": {}}
        disabled: set[str] = set()

        class FakeResp:
            def __init__(self, payload: dict):
                self._raw = json.dumps(payload).encode("utf-8")

            def read(self) -> bytes:
                return self._raw

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

        def fake_urlopen(req, timeout=0):
            key = req.headers.get("X-goog-api-key") or req.headers.get("x-goog-api-key")
            model_part = req.full_url.split("/models/")[1].split(":")[0]
            seen_calls.append((key, model_part))
            if key == "key-1-rpd":
                raise _make_http_error(429, {"error": {"message": "GenerateRequestsPerDay exceeded"}})
            return FakeResp({
                "candidates": [{
                    "finishReason": "STOP",
                    "content": {"parts": [{"text": json.dumps({"items": [{"unit_id": "u1", "summary": "ok"}]})}]},
                }]
            })

        pack = [{
            "unit_id": "u1",
            "exam": "sbi-po",
            "subject": "quant",
            "title": "Test",
            "turn_range": "T1-2",
            "date": "2026-12-07",
            "text": "Sample text",
        }]
        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            items, used_model = distill.call_gemini_pack(
                pack,
                [("gemini-4-hydrogen", "MEDIUM"), ("gemini-3.8-flash", "MEDIUM")],
                ring,
                disabled,
                distill.Counter(),
                qstate,
            )

        self.assertIsNotNone(items)
        self.assertEqual(used_model, "gemini-4-hydrogen:medium")
        self.assertEqual(seen_calls, [("key-1-rpd", "gemini-4-hydrogen"), ("key-2-ok", "gemini-4-hydrogen")])

    def test_semantic_embed_rotates_on_429_and_succeeds_with_second_key(self):
        ring = gemini_keys.GeminiKeyRing(["embed-k1", "embed-k2"])
        seen_keys: list[str] = []
        qstate = {"pacific_date": "2026-12-07", "counts": {}, "exhausted": {}}
        items: dict[str, dict] = {}
        units = [{
            "unit_id": "doc1::mastery",
            "sha1": "abc123",
            "facet": "mastery",
            "date": "2026-12-07",
            "label": "Test Unit",
            "text": "Test embedding text",
        }]

        def fake_batch_embed(texts: list[str], api_key: str) -> list[list[float]]:
            seen_keys.append(api_key)
            if api_key == "embed-k1":
                raise _make_http_error(429, {"error": {"message": "limit: 0 PerDay"}})
            return [[0.01] * semantic.EMBED_DIMS for _ in texts]

        with mock.patch.object(semantic, "batch_embed_gemini", side_effect=fake_batch_embed):
            dense_vecs, batches = semantic.refresh_embeddings(units, items, ring, qstate)

        self.assertEqual(batches, 1)
        self.assertIn("doc1::mastery", dense_vecs)
        self.assertEqual(seen_keys, ["embed-k1", "embed-k2"])


if __name__ == "__main__":
    unittest.main()
