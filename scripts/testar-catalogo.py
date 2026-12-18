"""Verifica a integração do catálogo sem publicar tags ou consultar a rede."""
import subprocess
import unittest
from unittest.mock import patch

import catalogo


TAG = "v0.1.16"
SHA = "a" * 40
PROJECT = {"id": 123, "topics": ["orca-plugin"], "license": "MIT",
           "private": False, "fork": False, "archived": False}
ENTRY = {"repoId": 123, "commit": SHA, "contentHash": "b" * 64}


class CatalogTest(unittest.TestCase):
    def test_catalog_within_one_hour(self):
        clock = [0]
        delays = []

        def sleep(seconds):
            delays.append(seconds)
            clock[0] += seconds

        with patch.object(catalogo, "check_project", return_value=123), \
                patch.object(catalogo, "confirmed", side_effect=lambda *_: clock[0] >= 3200), \
                patch.object(catalogo.time, "monotonic", side_effect=lambda: clock[0]), \
                patch.object(catalogo.time, "sleep", side_effect=sleep), patch("builtins.print"):
            catalogo.wait_for(TAG, SHA, 3600)
        self.assertEqual(delays[0], 120)
        self.assertEqual(delays[-1], 300)
        self.assertLess(clock[0], 3600)

    def test_final_wait_is_bounded(self):
        with patch.object(catalogo, "check_project", return_value=123), \
                patch.object(catalogo, "confirmed", return_value=False), \
                patch.object(catalogo.time, "monotonic", side_effect=[0, 3550, 3600]), \
                patch.object(catalogo.time, "sleep") as sleep:
            with self.assertRaises(catalogo.Conflict):
                catalogo.wait_for(TAG, SHA, 3600)
            sleep.assert_called_once_with(50)

    def test_delayed_index_and_transient_failure(self):
        with patch.object(catalogo, "api", side_effect=[
            PROJECT, None, subprocess.TimeoutExpired("gh", 35), ENTRY
        ]) as api, patch.object(catalogo.time, "sleep") as sleep:
            catalogo.wait_for(TAG, SHA, 4800)
            self.assertEqual(sleep.call_count, 2)
            self.assertEqual(api.call_args.args[1], '.["elourenco.legion@0.1.16"]')

    def test_conflicting_source_or_hash_never_retries(self):
        for change in ({"repoId": 999}, {"commit": "f" * 40}, {"contentHash": "incompleto"}):
            with patch.object(catalogo, "api", side_effect=[PROJECT, dict(ENTRY, **change)]), \
                    patch.object(catalogo.time, "sleep") as sleep:
                with self.assertRaises(catalogo.Conflict):
                    catalogo.wait_for(TAG, SHA, 4800)
                sleep.assert_not_called()

    def test_unlisted_is_not_success(self):
        with patch.object(catalogo, "api", side_effect=[PROJECT, None]):
            with self.assertRaisesRegex(catalogo.Conflict, "sem confirmação"):
                catalogo.wait_for(TAG, SHA, 0)

    def test_invalid_discovery_conditions(self):
        for change in ({"topics": []}, {"private": True}, {"fork": True}, {"archived": True}, {"license": None}):
            with patch.object(catalogo, "api", return_value=dict(PROJECT, **change)):
                with self.assertRaises(catalogo.Conflict):
                    catalogo.check_project()

    def test_only_previous_can_use_ancestor(self):
        for previous in (True, False):
            cmd = ["catalogo.py", SHA] + (["--previous"] if previous else [])
            with patch.object(catalogo.sys, "argv", cmd), \
                    patch.object(subprocess, "check_output", side_effect=[
                        SHA, '{"version":"0.1.16","id":"legion","manifestVersion":2}', "b" * 40
                    ]), patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0)), \
                    patch.object(catalogo, "wait_for") as wait:
                catalogo.main()
                wait.assert_called_once_with(TAG, "b" * 40 if previous else SHA, 0)


if __name__ == "__main__":
    unittest.main()
