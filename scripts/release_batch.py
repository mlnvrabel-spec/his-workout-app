"""Workout Split's shared queue. Only 'deploy' can update production."""
import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO = "https://github.com/mlnvrabel-spec/his-workout-app.git"
MAIN = "refs/heads/main"
READY = "refs/heads/agent/ready"


def git(*args):
    return subprocess.check_output(["git", *args], encoding="utf-8").strip()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def heads():
    # Explicit remote and refs. Never rely on a chat's possibly stale origin/main.
    rows = git("ls-remote", "--refs", REPO, MAIN, READY).splitlines()
    refs = {ref: sha for sha, ref in (row.split() for row in rows)}
    require(MAIN in refs, "Cannot identify production main.")
    return refs[MAIN], refs.get(READY)


def queue_base(main, ready):
    if not ready or main == ready:
        return main
    fork = git("merge-base", main, ready)
    require(fork in (main, ready), "Diverged queue. Reconcile and retest in isolation.")
    return ready if fork == main else main


def check_history(base, tip):
    commits = git("rev-list", "--reverse", "--parents", f"{base}..{tip}").splitlines()
    parent = base
    for row in commits:
        sha, *parents = row.split()
        require(parents == [parent], "Nonlinear queue. Review each pending change.")
        message = git("log", "-1", "--format=%B", sha)
        require(not re.search(r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*(?:[\w.-]+/[\w.-]+)?#\d+", message, re.I),
                "Use Refs, then close issues only after live verification.")
        require(re.search(r"^Ready-For: my-split\nChecks: \S[^\n]*\Z", message, re.M),
                f"Missing readiness or check evidence on {sha}.")
        print(sha, message.splitlines()[0], message.splitlines()[-1], flush=True)
        parent = sha
    require(parent == tip, "Incomplete queue history.")


def verify_config(config):
    # A true rule can override a matching false rule on Vercel.
    rules = config.get("git", {}).get("deploymentEnabled")
    require(isinstance(rules, dict) and rules.get("agent/ready") is False
            and rules.get("agent/**") is False and rules.get("codex/**") is False
            and all(value is False for value in rules.values())
            and all(key.startswith(("agent/", "codex/")) for key in rules),
            "Unsafe deployment rules. Keep agent branches excluded and main enabled.")


def check():
    verify_config(json.loads(Path("vercel.json").read_text(encoding="utf-8")))
    npm = shutil.which("npm.cmd" if sys.platform == "win32" else "npm")
    require(npm, "Install npm to run the release gates.")
    for arguments in (["run", "verify:agent-setup"], ["test"], ["run", "build"]):
        subprocess.run([npm, *arguments], check=True)


def clean_checkout(sha):
    require(git("rev-parse", "HEAD") == sha and not git("status", "--porcelain"),
            "Use a clean isolated checkout of the exact candidate.")
    config = json.loads(git("show", f"{sha}:vercel.json"))
    verify_config(config)


def run(action, pin=None):
    require(Path("scripts/release_batch.py").is_file(), "Run from the project root.")
    if action == "check":
        check()
        return
    require(action in ("status", "queue", "deploy"), "Unknown operation.")
    if action != "status":
        require(re.fullmatch(r"[a-f0-9]{40}", pin or ""), "Supply the reviewed full commit SHA.")
    main, ready = heads()
    git("fetch", "--quiet", "--no-tags", "--no-write-fetch-head", REPO, main, *([ready] if ready else []))
    base = queue_base(main, ready)
    print(f"main {main}\nagent/ready {ready or '(absent)'}\nbase {base}", flush=True)
    check_history(main, base)
    if action == "status" or (action == "deploy" and base == main):
        if base == main:
            print("No pending commits. Check the existing production deployment.")
        return

    if action == "queue":
        require(git("rev-list", "-1", "--parents", pin).split() == [pin, base],
                "Append one reviewed fix to the latest base. Reapply and retest if stale.")
        check_history(base, pin)
        target = READY
    else:
        require(pin == base, "Ready batch changed. Inspect it again.")
        target = MAIN
    clean_checkout(pin)
    if action == "deploy":
        check()
        clean_checkout(pin)
    require(heads() == (main, ready), "Remote moved during verification. Recheck before writing.")
    # One explicit fast-forward only. A competing writer cannot overwrite a newer tip.
    git("push", "--no-follow-tags", REPO, f"{pin}:{target}")
    actual = heads()[0 if target == MAIN else 1]
    require(actual == pin, "Remote changed. Inspect history before attempting another push.")
    print(f"Confirmed {target} at {pin}.", flush=True)
    if target == MAIN:
        print("Verify the live Vercel revision and behavior before closing issues.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("status", "check", "queue", "deploy"), nargs="?", default="status")
    parser.add_argument("pin", nargs="?", help="Full reviewed SHA, required for queue or deploy")
    args = parser.parse_args()
    try:
        run(args.action, args.pin)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Batch stopped. Inspect remote state before retrying. {exc}")
