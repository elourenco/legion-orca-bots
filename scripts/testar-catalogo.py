"""Verifica a integração do catálogo sem publicar tags ou consultar a rede."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import catalogo


TAG = "v0.1.16"
SHA = "a" * 40
PROJECT = {"id": 123, "topics": ["orca-plugin"], "license": "MIT",
           "private": False, "fork": False, "archived": False}
ENTRY = {"repoId": 123, "commit": SHA, "contentHash": "b" * 64}


class CatalogTest(unittest.TestCase):
    def test_confirmed(self):
        with patch.object(catalogo, "api", side_effect=[PROJECT, ENTRY]) as api:
            self.assertTrue(catalogo.check(TAG, SHA))
            self.assertEqual(api.call_args.args[1], '.["elourenco.legion@0.1.16"]')

    def test_rejection_only_releases_the_matching_predecessor(self):
        rejected = {"state": "rejected", "ref": TAG, "reasons": [{"category": "binary-files"}]}
        with patch.object(catalogo, "api", side_effect=[PROJECT, None, rejected]):
            with self.assertRaisesRegex(catalogo.Conflict, "binary-files"):
                catalogo.check(TAG, SHA)
        with patch.object(catalogo, "api", side_effect=[PROJECT, None, rejected]):
            self.assertTrue(catalogo.check(TAG, SHA, previous=True))
        for status in (None, dict(rejected, ref="v0.1.15"), {"state": "listed"}):
            with patch.object(catalogo, "api", side_effect=[PROJECT, None, status]):
                self.assertFalse(catalogo.check(TAG, SHA, previous=True))

    def test_lookup_failure_stops_publication(self):
        with patch.object(catalogo, "api", side_effect=[PROJECT, subprocess.TimeoutExpired("gh", 35)]):
            with self.assertRaises(subprocess.TimeoutExpired):
                catalogo.check(TAG, SHA, previous=True)

    def test_conflicting_source_or_hash(self):
        for change in ({"repoId": 999}, {"commit": "f" * 40}, {"contentHash": "incompleto"}):
            with patch.object(catalogo, "api", side_effect=[PROJECT, dict(ENTRY, **change)]):
                with self.assertRaises(catalogo.Conflict):
                    catalogo.check(TAG, SHA, previous=True)

    def test_recovery_is_limited_to_the_cancelled_merges(self):
        base = "c88433d42c466128c76028bbfb3d059782eb869e"
        with patch.object(catalogo, "latest_tag", return_value="v1.0.0"), \
                patch.object(catalogo, "git", side_effect=["v1.0.0", SHA, SHA]):
            self.assertEqual(catalogo.previous_release(base, "v1.0.2"), ("v1.0.0", SHA))
        with patch.object(catalogo, "git", return_value=""):
            self.assertEqual(catalogo.previous_release(SHA, TAG), (TAG, None))
        with patch.object(catalogo, "git", side_effect=[TAG, SHA, "f" * 40]):
            with self.assertRaises(catalogo.Conflict):
                catalogo.previous_release("b" * 40, TAG)

    def test_pending_skips_publish_and_rerun_can_resume(self):
        manifest = '{"version":"0.1.16","id":"legion","manifestVersion":2}'
        for existing, confirmed, expected in [("", False, "false"), ("", True, "true"), ("v0.1.17", False, "true")]:
            with tempfile.TemporaryDirectory() as folder:
                output = Path(folder) / "out"
                with patch.dict(os.environ, {"GITHUB_OUTPUT": str(output), "GITHUB_STEP_SUMMARY": str(output.parent / "summary")}), \
                        patch.object(catalogo.sys, "argv", ["catalogo.py", SHA, "--previous"]), \
                        patch.object(catalogo, "git", side_effect=[SHA, manifest, existing]), \
                        patch.object(catalogo, "manifest_tag", return_value="v0.1.17"), \
                        patch.object(catalogo, "previous_release", return_value=(TAG, SHA)), \
                        patch.object(catalogo, "check", return_value=confirmed) as check:
                    catalogo.main()
                    self.assertEqual(output.read_text(), f"ready={expected}\n")
                    if existing:
                        check.assert_not_called()
                    else:
                        check.assert_called_once_with(TAG, SHA, True)

    def test_invalid_discovery_conditions(self):
        for change in ({"topics": []}, {"private": True}, {"fork": True}, {"archived": True}, {"license": None}):
            with patch.object(catalogo, "api", return_value=dict(PROJECT, **change)):
                with self.assertRaises(catalogo.Conflict):
                    catalogo.check_project()

if __name__ == "__main__":
    unittest.main()
