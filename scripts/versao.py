"""Prepara e verifica a versão registrada no manifesto do Orca."""
import argparse
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "orca-plugin.json"
TAG = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def read_manifest(contents):
    manifest = json.loads(contents)
    if not isinstance(manifest, dict) or manifest.get("id") != "legion":
        raise ValueError(f"{MANIFEST} deve declarar o ID legion.")
    version = manifest.get("version")
    if not isinstance(version, str) or not TAG.fullmatch(f"v{version}"):
        raise ValueError(f"{MANIFEST} deve declarar version no formato X.Y.Z.")
    return manifest


def manifest_tag(ref):
    if git("ls-tree", ref, "--", MANIFEST):
        manifest = read_manifest(git("show", f"{ref}:{MANIFEST}"))
        return "v" + manifest["version"]
    return None


def latest_tag(sha):
    tags = git("tag", "--sort=-version:refname", "--merged", sha).splitlines()
    return next((tag for tag in tags if TAG.fullmatch(tag)), None)


def previous_tag(ref):
    sha = git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}")
    current = manifest_tag(sha)
    if current:
        return current
    return latest_tag(sha)


def next_versions(base):
    current = previous_tag(base) or "v0.0.0"
    major, minor, patch = map(int, current[1:].split("."))
    return f"v{major}.{minor}.{patch + 1}", f"v{major}.{minor + 1}.0", f"v{major + 1}.0.0"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_mutually_exclusive_group()
    commands.add_argument("--preparar", nargs="?", const="origin/main", metavar="BASE")
    commands.add_argument("--conferir", metavar="BASE")
    commands.add_argument("--anterior", nargs="?", const="HEAD^1", metavar="BASE")
    size = cli.add_mutually_exclusive_group()
    size.add_argument("--minor", action="store_true", help="prepara a próxima versão secundária")
    size.add_argument("--major", action="store_true", help="prepara a próxima versão principal")
    args = cli.parse_args()
    if (args.minor or args.major) and not args.preparar:
        cli.error("--minor e --major requerem --preparar")

    try:
        if args.preparar:
            patch, minor, major = next_versions(args.preparar)
            version = major if args.major else minor if args.minor else patch
            path = ROOT / MANIFEST
            manifest = read_manifest(path.read_text(encoding="utf-8"))
            if manifest["version"] != version[1:]:
                manifest["version"] = version[1:]
                path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                                encoding="utf-8")
            print(version)
        elif args.anterior:
            print(latest_tag(args.anterior) or "")
        else:
            version = manifest_tag("HEAD")
            if args.conferir:
                patch, minor, major = next_versions(args.conferir)
                if version not in (patch, minor, major):
                    cli.error(f"{MANIFEST} em HEAD deve declarar {patch[1:]}, {minor[1:]} ou {major[1:]}. "
                              f"Valor encontrado: {version or 'manifesto ausente'}. "
                              "Atualize a branch e execute bash scripts/versao.sh --preparar.")
                if (git("tag", "--list", version)
                        and git("rev-parse", f"refs/tags/{version}^{{commit}}") != git("rev-parse", "HEAD")):
                    cli.error(f"A tag {version} pertence a outro commit.")
            if version is None:
                cli.error(f"{MANIFEST} ausente em HEAD.")
            print(version)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        cli.error(str(error))


if __name__ == "__main__":
    main()
