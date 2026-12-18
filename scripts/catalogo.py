"""Confere a publicação automática do Legion sem modificar o índice comunitário."""
import argparse
import json
import os
import re
import subprocess
import sys
import time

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


def wait_for(tag, sha, seconds):
    if not re.fullmatch(r"v\d+\.\d+\.\d+", tag) or not re.fullmatch("[a-f0-9]{40}", sha):
        raise Conflict("Tag ou SHA inválido.")
    start = time.monotonic()
    deadline = start + seconds
    repo_id = None
    while True:
        try:
            repo_id = repo_id or check_project()
            if confirmed(tag, sha, repo_id):
                message = f"Orca confirmou {PLUGIN} {tag} no commit {sha}."
                print(message)
                if os.getenv("GITHUB_STEP_SUMMARY"):
                    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
                        print(message, f"[Ver catálogo](https://orca.dev/plugins/{REPO})", file=file)
                return
            reason = "versão ainda sem registro"
        except (subprocess.SubprocessError, json.JSONDecodeError, KeyError, TypeError):
            reason = "consulta ao GitHub indisponível ou resposta inválida"
        now = time.monotonic()
        remaining = deadline - now
        if remaining <= 0:
            raise Conflict(f"{tag} sem confirmação no Orca ({reason}). Confira https://orca.dev/plugins/{REPO} "
                           "e reexecute o job no mesmo SHA quando a pendência estiver resolvida.")
        delay = min(120 if now - start < 900 else 300, remaining)
        print(f"{tag} · {reason}. Espera de {int(now - start)} s. Nova consulta em {delay:.0f} s.", flush=True)
        time.sleep(delay)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("revision", help="Commit local da versão a conferir")
    parser.add_argument("--previous", action="store_true", help="Aceitar a tag ancestral da base")
    parser.add_argument("--wait", type=int, default=0, help="Espera máxima em segundos")
    args = parser.parse_args()
    sha = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options",
                                   args.revision + "^{commit}"], text=True).strip()
    manifest = json.loads(subprocess.check_output(["git", "show", sha + ":orca-plugin.json"]))
    if manifest["id"] != "legion" or manifest["manifestVersion"] != 2:
        raise Conflict("Identidade do plugin incompatível com o catálogo.")
    tag = "v" + manifest["version"]
    if not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise Conflict("Versão inválida no manifesto.")
    # A base pode conter pushes sem publicação desde a última tag.
    ref = "refs/tags/" + tag
    if args.previous and subprocess.run(["git", "show-ref", "--verify", "--quiet", ref]).returncode == 0:
        target = subprocess.check_output(["git", "rev-parse", ref + "^{commit}"], text=True).strip()
        if subprocess.run(["git", "merge-base", "--is-ancestor", target, sha]).returncode != 0:
            raise Conflict("A tag não pertence à história da base.")
        sha = target
    wait_for(tag, sha, args.wait)


if __name__ == "__main__":
    try:
        main()
    except Conflict as error:
        sys.exit(str(error))
