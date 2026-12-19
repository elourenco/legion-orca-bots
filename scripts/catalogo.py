"""Confere a publicação automática do Legion sem modificar o índice comunitário."""
import argparse
import json
import os
import re
import subprocess
import sys

from versao import TAG, git, latest_tag, manifest_tag

CATALOG = "stablyai/orca-community-plugins"
PLUGIN = "elourenco.legion"
REPO = "elourenco/legion-orca-bots"


class Conflict(Exception):
    pass


def api(endpoint, query):
    result = subprocess.run(
        ["gh", "api", "-H", "Accept: application/vnd.github.raw+json", "repos/" + endpoint,
         "--jq", query + " | tojson"],
        capture_output=True, text=True, check=True, timeout=35,
    )
    return json.loads(result.stdout)


def check_project():
    project = api(REPO, "{id,private,fork,archived,topics,license:.license.spdx_id}")
    if (project["private"] or project["fork"] or project["archived"] or
            "orca-plugin" not in project["topics"] or not project["license"]):
        raise Conflict("Confira visibilidade pública, licença, estado do repositório e tópico orca-plugin.")
    return project["id"]


def confirmed(tag, sha, repo_id):
    key = f"{PLUGIN}@{tag[1:]}"
    record = api(f"{CATALOG}/contents/releases.lock.json", f'.["{key}"]')
    if record is None:
        return False
    if record["commit"] != sha or record["repoId"] != repo_id:
        raise Conflict(f"{key} já pertence a outro SHA ou repositório. Nunca mova uma tag publicada.")
    if not re.fullmatch("[a-f0-9]{64}", record["contentHash"]):
        raise Conflict("Hash de conteúdo inválido no registro do Orca.")
    return True


def check(tag, sha, previous=False):
    if not TAG.fullmatch(tag) or not re.fullmatch("[a-f0-9]{40}", sha):
        raise Conflict("Tag ou SHA inválido.")
    if confirmed(tag, sha, check_project()):
        print(f"Orca confirmou {PLUGIN} {tag} no commit {sha}.")
        return True
    status = api(f"{CATALOG}/contents/status.json", f'.repos["{REPO}"]')
    if status and status.get("state") == "rejected" and status.get("ref") == tag:
        reasons = json.dumps(status.get("reasons"), ensure_ascii=False)
        message = f"Orca rejeitou {tag}: {reasons}"
        if not previous:
            raise Conflict(message)
        print(f"::warning::{message}. Prosseguindo com a versão corretiva.")
        return True
    return False


def previous_release(base, tag):
    # Os merges 20 e 21 ficaram sem tag após a rejeição da 1.0.0.
    # Limite a recuperação à base exata, sem pular outros merges em andamento.
    if base == "c88433d42c466128c76028bbfb3d059782eb869e":
        tag = latest_tag(base)
        if tag not in {"v1.0.0", "v1.0.1", "v1.0.2"}:
            raise Conflict("Tag de recuperação ausente ou inesperada.")
    if not tag:
        raise Conflict("Versão anterior ausente no manifesto.")
    if not git("tag", "--list", tag):
        return tag, None
    target = git("rev-parse", f"refs/tags/{tag}^{{commit}}")
    if git("merge-base", target, base) != target:
        raise Conflict("A tag não pertence à história da base.")
    return tag, target


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("revision", help="Commit local da versão a conferir")
    parser.add_argument("--previous", action="store_true", help="Verificar a base antes de publicar")
    args = parser.parse_args()
    sha = git("rev-parse", "--verify", "--end-of-options", args.revision + "^{commit}")
    manifest = json.loads(git("show", sha + ":orca-plugin.json"))
    if manifest["id"] != "legion" or manifest["manifestVersion"] != 2:
        raise Conflict("Identidade do plugin incompatível com o catálogo.")
    tag = "v" + manifest["version"]
    # Uma tag já criada neste SHA pode ter substituído a rejeição anterior.
    # publicar.sh ainda valida a referência remota antes de retomar o rascunho.
    resume = args.previous and manifest_tag("HEAD") in git("tag", "--points-at", "HEAD").splitlines()
    if args.previous and not resume:
        tag, sha = previous_release(sha, tag)
    ready = resume or (bool(sha) and check(tag, sha, args.previous))
    if not ready:
        reason = "aguarda indexação no Orca" if sha else "ainda não tem tag"
        action = ("Publicação adiada. Após a confirmação, reexecute todos os jobs deste push."
                  if args.previous else "Release publicada no GitHub. Confira o catálogo mais tarde.")
        message = f"{tag} {reason}. {action}"
        if not os.getenv("GITHUB_OUTPUT"):
            raise Conflict(message)
        print(f"::warning::{message}")
        if os.getenv("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
                print(message, file=file)
    if os.getenv("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
            print(f"ready={str(ready).lower()}", file=file)


if __name__ == "__main__":
    try:
        main()
    except (Conflict, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError) as error:
        sys.exit(str(error))
