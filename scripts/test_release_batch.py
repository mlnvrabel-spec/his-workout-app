"""Use real Git history and local refs in place of GitHub. No network or deployments."""
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import release_batch as batch

git = batch.git
CONFIG = Path(__file__).resolve().parents[1] / "vercel.json"


class BatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        git("init", "--quiet", "--initial-branch=worker")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "fixture@example.invalid")
        git("config", "commit.gpgSign", "false")
        Path("scripts").mkdir()
        Path("scripts/release_batch.py").touch()
        Path("vercel.json").write_bytes(CONFIG.read_bytes())
        self.initial = self.commit("main", ready=False)
        git("update-ref", batch.MAIN, self.initial)
        self.writes = []
        transport = patch.object(batch, "git", side_effect=self.local_git)
        transport.start()
        self.addCleanup(transport.stop)
        output = contextlib.redirect_stdout(io.StringIO())
        output.__enter__()
        self.addCleanup(output.__exit__, None, None, None)

    def local_git(self, *args):
        if args[0] == "ls-remote":
            self.assertEqual(args[1:], ("--refs", batch.REPO, batch.MAIN, batch.READY))
            return git("for-each-ref", "--format=%(objectname) %(refname)", batch.MAIN, batch.READY)
        if args[0] == "fetch":
            self.assertIn(batch.REPO, args)
            return ""
        if args[0] == "push":
            self.assertEqual(args[1:3], ("--no-follow-tags", batch.REPO))
            self.assertEqual(len(args), 4)
            sha, ref = args[3].split(":")
            self.assertIn(ref, (batch.MAIN, batch.READY))
            old = git("for-each-ref", "--format=%(objectname)", ref)
            if old:
                self.assertEqual(git("merge-base", sha, old), old)
            self.writes.append((ref, sha))
            return git("update-ref", ref, sha, old or "0" * 40)
        return git(*args)

    def commit(self, title, ready=True):
        Path("change").write_text(title)
        git("add", "-A")
        msg = title + ("\n\nReady-For: my-split\nChecks: focused test passed" if ready else "")
        git("commit", "-q", "-m", msg)
        return git("rev-parse", "HEAD")

    def test_multiple_chats_one_production_write_and_no_replay(self):
        first = self.commit("One")
        batch.run("queue", first)
        second = self.commit("Two")
        batch.run("queue", second)
        batch.run("status")
        self.assertEqual(batch.heads(), (self.initial, second))
        with patch.object(batch, "check") as gates:
            batch.run("deploy", second)
            batch.run("deploy", second)
            gates.assert_called_once()
        self.assertEqual(self.writes, [(batch.READY, first), (batch.READY, second), (batch.MAIN, second)])
        self.assertEqual(batch.heads(), (second, second))

    def test_queue_requires_one_tested_child_and_exact_pin(self):
        bad = self.commit("Unreviewed", ready=False)
        with self.assertRaisesRegex(ValueError, "evidence"):
            batch.run("queue", bad)
        with self.assertRaisesRegex(ValueError, "one reviewed fix"):
            batch.run("queue", self.commit("Stacked"))
        with self.assertRaisesRegex(ValueError, "full commit"):
            batch.run("deploy", "main")
        self.assertFalse(self.writes)

    def test_hold_back_auto_closure_and_improper_config(self):
        with self.assertRaisesRegex(ValueError, "Refs"):
            batch.run("queue", self.commit("Fixes #123"))
        for rule, value in [("agent/ready", True), ("main", False), ("**", True)]:
            cfg = json.loads(CONFIG.read_bytes())
            cfg["git"]["deploymentEnabled"][rule] = value
            with self.assertRaisesRegex(ValueError, "Unsafe"):
                batch.verify_config(cfg)
        self.assertFalse(self.writes)

    def test_stale_writer_and_stale_release(self):
        one = self.commit("One")
        batch.run("queue", one)
        git("switch", "--quiet", "--detach", self.initial)
        other = self.commit("Other")
        with self.assertRaisesRegex(ValueError, "one reviewed fix"):
            batch.run("queue", other)
        with self.assertRaisesRegex(ValueError, "batch changed"):
            batch.run("deploy", self.initial)
        git("update-ref", batch.MAIN, other)
        with self.assertRaisesRegex(ValueError, "Diverged"):
            batch.run("deploy", one)
        self.assertEqual(self.writes, [(batch.READY, one)])

    def test_dirty_failed_and_moving_candidates_never_ship(self):
        sha = self.commit("Tested")
        batch.run("queue", sha)
        Path("unfinished").touch()
        with self.assertRaisesRegex(ValueError, "clean"):
            batch.run("deploy", sha)
        Path("unfinished").unlink()
        with patch.object(batch, "check", side_effect=subprocess.CalledProcessError(1, "npm test")):
            with self.assertRaises(subprocess.CalledProcessError):
                batch.run("deploy", sha)
        with patch.object(batch, "check", side_effect=lambda: git("update-ref", batch.MAIN, sha)):
            with self.assertRaisesRegex(ValueError, "Remote moved"):
                batch.run("deploy", sha)
        self.assertEqual(self.writes, [(batch.READY, sha)])


if __name__ == "__main__":
    unittest.main()
