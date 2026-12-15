"""Monta um ZIP do commit indicado e testa a instalação a partir do ZIP."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "README.md", "Referencia.html", "config.json", "instalar.py",
    "docs/instalacao.md", "docs/fluxo.html", "docs/assets/fluxo.svg",
    "docs/assets/banner.svg", "skills/NOTICE.md",
    ":(glob)bots/*/SOUL.md", ":(glob)skills/*/SKILL.md",
    ":(glob)skills/*/agents/openai.yaml",
)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def validate(archive, folder):
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        with ZipFile(archive) as package:
            for entry in package.infolist():
                if not entry.filename.startswith(folder + "/") or ".." in Path(entry.filename).parts:
                    raise ValueError(f"Caminho inválido no pacote: {entry.filename}")
                if stat.S_ISLNK(entry.external_attr >> 16):
                    raise ValueError(f"Link simbólico no pacote: {entry.filename}")
            package.extractall(root)
        project = root / folder
        data = json.loads((project / "config.json").read_text(encoding="utf-8"))
        bots = data["bots"]
        snapshot = (project / "Referencia.html").read_text(encoding="utf-8")
        embedded = json.JSONDecoder().raw_decode(snapshot.split("const data=", 1)[1])[0]
        profiles = [
            dict(bot, soul=(project / "bots" / bot["chave"] / "SOUL.md").read_text(encoding="utf-8"))
            for bot in bots
        ]
        if embedded != dict(data, bots=profiles):
            raise ValueError("Atualize os dados de Referencia.html para corresponder aos perfis.")

        registry = root / "bots"
        for i, bot in enumerate(bots):
            dest = registry / str(i)
            dest.mkdir(parents=True)
            meta = {"id": str(i), "name": bot["nome"], "agent": bot["agente"]}
            (dest / "bot.json").write_text(json.dumps(meta), encoding="utf-8")

        def install(*args):
            return subprocess.check_output(
                [sys.executable, "instalar.py", "--raiz", str(registry), *args],
                cwd=project, text=True, env={**os.environ, "HOME": str(root)},
            )

        # O primeiro bot precisa orientar o cadastro dos demais sem depender deles.
        install("--bot", "Orchestrator", "--gerar", str(root / "inicio"))
        prompt = (root / "inicio/orchestrator/SOUL.md").read_text(encoding="utf-8")
        for bot in bots:
            row = next((line for line in prompt.splitlines()
                        if line.startswith(f"| {bot['nome']} | ")), "")
            expected = [bot["agente"], bot["modelo"] or "padrão", bot["esforco"] or "padrão",
                        *bot["skills"], *bot["mcp"]]
            if not row or any(field not in row for field in expected):
                raise ValueError(f"Diagnóstico incompleto para {bot['nome']}.")

        install("--gerar", str(root / "perfis"))
        install()
        if list(registry.glob("*/SOUL.md")):
            raise ValueError("A simulação alterou os perfis.")
        install("--aplicar")
        print(install("--verificar"), end="")
        install("--aplicar")
        if len(list(root.glob("backup-orca-*"))) != 1:
            raise ValueError("A reaplicação não foi idempotente.")
        for i, bot in enumerate(bots):
            generated = root / "perfis" / bot["chave"]
            for source in generated.rglob("*"):
                if source.is_file():
                    target = registry / str(i) / source.relative_to(generated)
                    if target.read_bytes() != source.read_bytes():
                        raise ValueError(f"Conteúdo instalado diverge de {source}")

        # O diagnóstico precisa distinguir personalização de dependência ausente.
        selected = registry / str(next(i for i, b in enumerate(bots) if b["chave"] == "orchestrator"))
        (selected / "SOUL.md").write_text("local", encoding="utf-8")
        missing = selected / "skills/humanizer/SKILL.md"
        missing.unlink()
        try:
            install("--bot", "Orchestrator", "--verificar")
        except subprocess.CalledProcessError as exc:
            if (exc.returncode != 1 or "diferente | SOUL.md" not in exc.output
                    or f"ausente | {missing.relative_to(selected)}" not in exc.output):
                raise
        else:
            raise ValueError("A verificação ignorou um perfil incompleto.")
        if missing.exists() or (selected / "SOUL.md").read_text(encoding="utf-8") != "local":
            raise ValueError("O diagnóstico alterou o perfil.")


def build(version, ref, output):
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Use uma versão no formato vX.Y.Z.")
    sha = git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}")
    folder = f"legion-orca-bots-{version}"
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"{folder}.zip"
    subprocess.run(
        ["git", "archive", "--format=zip", "-9", f"--prefix={folder}/",
         f"--output={archive.resolve()}", sha, "--", *FILES],
        cwd=ROOT, check=True, env={**os.environ, "TZ": "UTC"},
    )
    validate(archive, folder)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(f"{digest}  {archive.name}\n", encoding="ascii")
    notes = (ROOT / "scripts/notas.md").read_text(encoding="utf-8")
    (output / "notas.md").write_text(
        notes.replace("@TAG@", version).replace("@SHA256@", digest), encoding="utf-8",
    )
    print(f"{archive} ({sha})\nSHA-256 {digest}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("version")
    cli.add_argument("--ref", default="HEAD")
    cli.add_argument("--output", type=Path, default=ROOT / "dist")
    args = cli.parse_args()
    build(args.version, args.ref, args.output)
