#!/usr/bin/env python3
"""Blocks a PR that adds a CONTENT_PREFIX file another open PR already
touches, or that is already on the base branch. The draft PR IS the claim.
Adapt CONTENT_PREFIX to this repo's content directory before use."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT_PREFIX = os.environ.get("CONTENT_PREFIX", "content/")


def run(cmd: list[str], timeout: int = 20) -> str:
    try:
        return subprocess.run(
            cmd, capture_output=True, text=True, cwd=ROOT, timeout=timeout, check=False
        ).stdout
    except Exception:
        return ""


def added_paths() -> list[str]:
    base = os.environ.get("BASE_SHA", "origin/main")
    out = run(["git", "diff", "--name-status", f"{base}...HEAD"])
    added = []
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) >= 2 and parts[0] == "A" and parts[-1].startswith(CONTENT_PREFIX):
            added.append(parts[-1])
    return added


def published(path: str) -> bool:
    base = os.environ.get("BASE_SHA", "origin/main")
    r = subprocess.run(
        ["git", "cat-file", "-e", f"{base}:{path}"], cwd=ROOT, capture_output=True, check=False
    )
    return r.returncode == 0


def sibling_pr_paths(this_pr: str) -> dict[str, int]:
    prs = json.loads(run(["gh", "pr", "list", "--state", "open", "--json", "number"]) or "[]")
    claims: dict[str, int] = {}
    for pr in prs:
        num = pr.get("number")
        if num is None or str(num) == str(this_pr):
            continue
        files = json.loads(run(["gh", "pr", "view", str(num), "--json", "files"]) or '{"files": []}')
        for f in files.get("files", []):
            p = f.get("path", "")
            if p.startswith(CONTENT_PREFIX):
                claims[p] = num
    return claims


def main() -> int:
    this_pr = os.environ.get("PR_NUMBER", "")
    added = added_paths()
    if not added:
        print("no new content files added, nothing to check")
        return 0
    problems = [f"{p}: already published" for p in added if published(p)]
    siblings = sibling_pr_paths(this_pr)
    problems += [f"{p}: claimed by open PR #{siblings[p]}" for p in added if p in siblings]
    if problems:
        print("CLAIM CHECK FAILED. Two contributors are working on the same entry.")
        for p in problems:
            print(f"  {p}")
        return 1
    print(f"claim check clean: {len(added)} new entr(y/ies), no collisions")
    return 0


if __name__ == "__main__":
    sys.exit(main())
