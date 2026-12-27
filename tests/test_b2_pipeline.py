import unittest
from datetime import date, timedelta

import audio


class TestB2AudioIntegration(unittest.TestCase):
    def test_apply_b2_urls_to_manifest_rewrites_and_restores_cleanly(self):
        manifest = {
            "tracks": [
                {
                    "id": "daily-briefing-2026-12-09",
                    "date": date.today().isoformat(),
                    "rel_path": "_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
                    "pages_path": "_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
                    "raw_url": "https://raw.githubusercontent.com/u/r/main/_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
                }
            ]
        }
        audio.apply_b2_urls_to_manifest(manifest, "https://ai-kb-b2.inikashx.workers.dev/")
        tr = manifest["tracks"][0]
        self.assertEqual(tr["storage"], "b2")
        self.assertEqual(tr["pages_path"], "")
        self.assertEqual(
            tr["b2_url"],
            "https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
        )
        self.assertEqual(tr["raw_url"], tr["b2_url"])

        audio.apply_b2_urls_to_manifest(manifest, "")
        self.assertEqual(tr["storage"], "repo")
        self.assertEqual(tr["pages_path"], "_ai_bundles/audio/daily-briefing-2026-12-09.mp3")
        self.assertNotIn("b2_url", tr)
        self.assertTrue(tr["raw_url"].endswith("/_ai_bundles/audio/daily-briefing-2026-12-09.mp3"))

    def test_prune_old_audio_preserves_remote_b2_tracks_within_retention_without_local_mp3(self):
        self.assertEqual(audio.RETENTION_DAYS, 365)
        recent_day = (date.today() - timedelta(days=300)).isoformat()
        expired_day = (date.today() - timedelta(days=audio.RETENTION_DAYS + 2)).isoformat()
        manifest = {
            "tracks": [
                {
                    "id": f"daily-briefing-{recent_day}",
                    "date": recent_day,
                    "rel_path": f"_ai_bundles/audio/daily-briefing-{recent_day}-missing-locally.mp3",
                    "storage": "b2",
                    "b2_url": f"https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-{recent_day}-missing-locally.mp3",
                },
                {
                    "id": f"daily-briefing-{expired_day}",
                    "date": expired_day,
                    "rel_path": f"_ai_bundles/audio/daily-briefing-{expired_day}-missing-locally.mp3",
                    "storage": "b2",
                    "b2_url": f"https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-{expired_day}-missing-locally.mp3",
                },
            ]
        }
        audio.prune_old_audio(manifest, b2_mode=True)
        self.assertEqual(len(manifest["tracks"]), 1)
        self.assertEqual(manifest["tracks"][0]["date"], recent_day)


if __name__ == "__main__":
    unittest.main()
