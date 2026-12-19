"""List GitHub PR templates from a verified destination ref, without checkout."""
import json
from pathlib import PurePosixPath
import subprocess
import sys


def matches(filename):
    path = PurePosixPath(filename.lower())
    parent = path.parent
    roots = {PurePosixPath(root) for root in (".", "docs", ".github")}
    return (parent in roots and path.name in {"pull_request_template.md", "pull_request_template.txt", "pull_request_template"}) or (
        parent.parent in roots and parent.name == "pull_request_template"
        and path.suffix in {".md", ".txt"}
    )


def discover(repo, ref):
    def git(*args):
        return subprocess.check_output(["git", "-C", repo, *args]).decode("utf-8")

    sha = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").strip()
    entries = git("ls-tree", "-z", "--full-tree", sha)
    for entry in entries.split("\0"):
        if entry.startswith("040000 "):
            directory = entry.split("\t", 1)[1]
            if directory.lower() in {".github", "docs", "pull_request_template"}:
                entries += git("ls-tree", "-rz", "--full-tree", sha, "--", directory)
    paths = []
    for entry in entries.split("\0"):
        if entry:
            meta, name = entry.split("\t", 1)
            if meta.startswith("100") and matches(name):
                paths.append(name)
    return {"revision": sha, "templates": sorted(paths)}


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Uso: templates.py REPOSITORIO REF")
    print(json.dumps(discover(*sys.argv[1:])))
