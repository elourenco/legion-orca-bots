"""Monta um ZIP do commit indicado e testa a instalação a partir do ZIP."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tempfile
from zipfile import ZipFile

if __package__:
    from .versao import MANIFEST, ROOT, TAG, git, manifest_tag, read_manifest
else:
    from versao import MANIFEST, ROOT, TAG, git, manifest_tag, read_manifest

FILES = (
    "README.md", "Referencia.html", "config.json", "instalar.py",
    "docs/instalacao.md", "docs/fluxo.html", "docs/assets/fluxo.svg",
    "docs/assets/legion-subagentes.svg", "skills/NOTICE.md", "scripts/sentry-leitura.mjs",
    "scripts/mcp-leitura.mjs", "scripts/researcher-leitura.mjs", "scripts/testar-painel.py",
    ":(glob)bots/*/SOUL.md", ":(glob)skills/*/SKILL.md",
    "skills/legion-pull-request/assets/alteracao.md", "skills/legion-pull-request/assets/correcao.md",
    "skills/legion-pull-request/scripts/templates.py",
    "skills/legion-git-specialist/assets/alteracao.md", "skills/legion-git-specialist/assets/correcao.md",
    "skills/legion-git-specialist/scripts/templates.py",
    "skills/legion-orchestrator/rota.py", "skills/legion-orchestrator/diagnostico.md",
    "skills/legion-orchestrator/painel.md", "skills/legion-orchestrator/painel.py",
    "skills/legion-orchestrator/painel.html", "skills/legion-orchestrator/subagentes.md",
    ":(glob)skills/*/agents/openai.yaml", "skills/diagram-design/LICENSE",
    ":(glob)skills/diagram-design/references/**/*.md",
    ":(glob)skills/diagram-design/assets/*.html", ":(glob)skills/diagram-design/scripts/*.py",
)


def check_binaries(sha):
    # O catálogo inspeciona a árvore da tag inteira, inclusive fora do ZIP.
    empty = git("hash-object", "-t", "tree", os.devnull)
    for entry in git("diff", "--numstat", "-z", empty, sha).split("\0"):
        if not entry.startswith("-\t-\t"):
            continue
        path = PurePosixPath(entry.split("\t", 2)[2])
        if path.suffix != ".png" or str(path.parent) not in {"plugin", "docs/assets"}:
            raise ValueError(f"Binário incompatível com o catálogo do Orca: {path}")


def plugin_files(sha):
    files = [MANIFEST, "LICENSE", "docs/plugin.md"]
    # As versões anteriores ao README modular não têm esses guias.
    guides = ("docs/compatibilidade.md", "docs/equipe.md", "docs/fontes.md", "docs/orquestracao.md", "docs/publicacao.md",
              "docs/painel.html", "docs/assets/painel.svg", "docs/subagentes.md", "docs/perfis.md",
              "docs/rotas.md", "docs/provedores.md", "docs/instalacao-dominio.md", "docs/mcp-app.md",
              "docs/politica-mcp.md", "docs/orca-isolado.md")
    tracked = git("ls-tree", "-r", "--name-only", "-z", sha, "--", "plugin", *guides)
    for entry in tracked.rstrip("\0").split("\0"):
        path = PurePosixPath(entry)
        if entry in guides:
            files.append(entry)
        elif ((path.parent == PurePosixPath("plugin")
                and path.suffix in {".mjs", ".html", ".css", ".png", ".py"}
                # Catálogos de tradução da interface (plugin/i18n.mjs).
                or path.parent == PurePosixPath("plugin/locales") and path.suffix == ".mjs")
                and not path.name.startswith(("test_", "fixture", "."))
                and not path.name.endswith((".test.mjs", ".spec.mjs"))):
            files.append(f":(literal){entry}")
    return files


def check_routes(coordinator):
    """Exercita o roteador instalado sem iniciar conversas nem depender do Orca."""
    def route(level, *args, limit=None):
        result = json.loads(subprocess.check_output(
            [sys.executable, str(coordinator / "rota.py"), *args], text=True, cwd=coordinator,
        ))
        steps = result["etapas"]
        expected = limit if limit is not None else (1, 2, 2, 3, 3)[level]
        if (result["nivel"] != level or result["limite"] != expected
                or not steps or any(not 1 <= len(step) <= expected for step in steps)):
            raise ValueError(f"Rota ou paralelismo incorreto para {args}: {result}")
        if args[0] == "entrega" and level:
            def position(prefix):
                indexes = [i for i, step in enumerate(steps) for task in step if task.startswith(prefix)]
                if len(indexes) != 1:
                    raise ValueError(f"Etapa ausente ou duplicada em {args}: {prefix}")
                return indexes[0]

            approval = position("Aprovação humana")
            implement = position("Developer: implementar")
            freeze = position("Developer: integrar" if "--docs" in args else "Developer: justificar")
            qa, review = position("QA Engineer: aceite"), position("Reviewer: diff")
            if not (approval < implement < freeze < min(qa, review)
                    and max(qa, review) < position("Orchestrator: conferir")
                    and (qa == review) == (expected > 1)):
                raise ValueError(f"Ordem de entrega incorreta para {args}: {steps}")
            if level == 4 and position("Reviewer: arquitetura") >= approval:
                raise ValueError("A revisão de arquitetura precisa anteceder a aprovação.")
            if "--docs" in args and not implement < position("Technical Writer: documentar") < freeze:
                raise ValueError("Escrita da documentação fora da etapa exclusiva.")
        return result

    if route(0, "consulta")["etapas"] != [["Orchestrator: responder"]]:
        raise ValueError("Consulta simples delegada sem necessidade.")
    investigation = route(0, "entrega", "--lacuna", "--local")
    if not investigation["reclassificar"] or investigation["etapas"] != [["Researcher: esclarecer lacuna"]]:
        raise ValueError("A investigação deve resolver a lacuna antes de reclassificar.")
    simple = route(1, "entrega", "--local")
    if any(role in str(simple) for role in ("Planner", "Researcher", "Technical Writer", "Product Designer")):
        raise ValueError("Especialista desnecessário na rota simples.")
    route(2, "entrega")
    route(2, "entrega", "--local", "--comportamento")
    plan = route(2, "plano", "--local", "--ux")
    if plan["etapas"] != [["Planner: viabilidade", "Product Designer: proposta"], ["Planner: plano"]]:
        raise ValueError("A proposta de UX e o plano não respeitaram o limite do pedido.")
    complex_route = route(3, "entrega", "--integracao", "--docs", "--design-review")
    if ([len(group) for group in complex_route["etapas"]].count(3) != 2
            or "Product Designer: Design Review" not in complex_route["etapas"][-2]):
        raise ValueError("Faltou preparação paralela ou Design Review.")
    route(4, "entrega", "--local", "--integracao", "--critico", "--docs")
    limited = route(3, "entrega", "--integracao", "--docs", "--capacidade", "2", limit=2)
    serial = route(4, "entrega", "--critico", "--docs", "--capacidade", "1", limit=1)
    if "Technical Writer: preparar" in str(limited) or "preparar" in str(serial):
        raise ValueError("Preparação redundante em ambiente com recursos limitados.")


def check_library(project):
    """O índice que o painel lê precisa descrever exatamente as skills e os recursos do ZIP."""
    index = project / "plugin/legion-index.mjs"
    if not index.is_file():
        # As versões anteriores à Biblioteca não têm índice.
        return
    skills = json.loads(index.read_text(encoding="utf-8").split("export default ", 1)[1])["skills"]
    found = {path.parent.name for path in project.glob("skills/*/SKILL.md")}
    if set(skills) != found:
        raise ValueError(f"Índice de skills diverge do pacote: {', '.join(sorted(set(skills) ^ found))}")
    for name, entry in skills.items():
        text = (project / "skills" / name / "SKILL.md").read_text(encoding="utf-8")
        # Mesmo cálculo de digest() em plugin/store.mjs.
        if hashlib.sha256(json.dumps(text, ensure_ascii=False).encode()).hexdigest() != entry["hash"]:
            raise ValueError(f"Atualize plugin/legion-index.mjs: {name}")
        for resource in entry["resources"]:
            path = project / "skills" / name / resource["path"]
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != resource["sha256"]:
                raise ValueError(f"Recurso ausente ou diferente do índice: {name}/{resource['path']}")
    if (project / "scripts/fixtures").exists():
        raise ValueError("Fixtures de teste não fazem parte do ZIP.")


def validate(archive, folder, plugin_tag=None):
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        with ZipFile(archive) as package:
            for entry in package.infolist():
                if not entry.filename.startswith(folder + "/") or ".." in Path(entry.filename).parts:
                    raise ValueError(f"Caminho inválido no pacote: {entry.filename}")
                if stat.S_ISLNK(entry.external_attr >> 16):
                    raise ValueError(f"Link simbólico no pacote: {entry.filename}")
            if plugin_tag:
                manifest = read_manifest(package.read(f"{folder}/{MANIFEST}"))
                if "v" + manifest["version"] != plugin_tag:
                    raise ValueError("O manifesto do ZIP diverge da revisão empacotada.")
                runtime = [manifest["main"], "docs/plugin.md", "LICENSE", manifest["icon"], manifest["cover"]["path"]]
                runtime.extend(image["path"] for image in manifest["screenshots"])
                runtime.extend(panel["entry"] for panel in manifest["contributes"]["panels"])
                missing = [path for path in runtime if f"{folder}/{path}" not in package.namelist()]
                if missing:
                    raise ValueError(f"Arquivos do plugin ausentes do ZIP: {', '.join(missing)}")
            package.extractall(root)
        project = root / folder
        check_library(project)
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
        for skill in ("humanizer", "i-have-adhd"):
            if (project / "skills" / skill).exists() or any(
                skill in bot["skills"] or skill in bot["soul"] for bot in profiles
            ):
                raise ValueError(f"Skill de comunicação obsoleta no pacote: {skill}")

        def create_registry(registry):
            for i, bot in enumerate(bots):
                dest = registry / str(i)
                dest.mkdir(parents=True)
                meta = {"id": str(i), "name": bot["nome"], "agent": bot["agente"]}
                (dest / "bot.json").write_text(json.dumps(meta), encoding="utf-8")
            return registry

        registry = create_registry(root / "bots")

        def install(*args):
            return subprocess.check_output(
                [sys.executable, "instalar.py", "--raiz", str(registry), *args],
                cwd=project, text=True, env={**os.environ, "HOME": str(root), "USERPROFILE": str(root)},
            )

        # O primeiro bot precisa orientar o cadastro dos demais sem depender deles.
        install("--bot", "Orchestrator", "--gerar", str(root / "inicio"))
        prompt = (root / "inicio/orchestrator/SOUL.md").read_text(encoding="utf-8")
        coordinator = root / "inicio/orchestrator/skills/legion-orchestrator"
        check_routes(coordinator)
        subprocess.run([sys.executable, "scripts/testar-painel.py"], cwd=project, check=True)
        diagnostic = (coordinator / "diagnostico.md").read_text(encoding="utf-8")
        if "diagnostico.md" not in prompt or "| Bot |" in prompt or "{{equipe}}" in diagnostic:
            raise ValueError("Confira a separação entre a Alma e o diagnóstico da equipe.")
        for bot in bots:
            row = next((line for line in diagnostic.splitlines()
                        if line.startswith(f"| {bot['nome']} | ")), "")
            expected = [bot["agente"], bot["modelo"] or "padrão", bot["esforco"] or "padrão",
                        *bot["skills"], *bot["mcp"]]
            if not row or any(field not in row for field in expected):
                raise ValueError(f"Diagnóstico incompleto para {bot['nome']}.")

        for skill in ("legion-orchestrator", "handoff"):
            path = f"skills/{skill}/SKILL.md"
            if path not in prompt or not (root / "inicio/orchestrator" / path).is_file():
                raise ValueError(f"Procedimento ausente do Orchestrator: {path}")
        for service in ("mcp", "sentry", "researcher"):
            if not (project / f"scripts/{service}-leitura.mjs").is_file():
                raise ValueError(f"Filtro ausente do pacote: {service}")

        def check_profile(key, name, skills):
            destination = root / f"perfil-{key}"
            install("--bot", name, "--gerar", str(destination))
            profile = destination / key
            soul = (profile / "SOUL.md").read_text(encoding="utf-8")
            for skill in skills:
                path = f"skills/{skill}/SKILL.md"
                if path not in soul or not (profile / path).is_file():
                    raise ValueError(f"Procedimento ausente do {name}: {path}")
            return profile, soul

        check_profile("researcher", "Researcher", ("research", "systematic-debugging", "legion-researcher"))
        designer, _ = check_profile("product-designer", "Product Designer", (
            "legion-product-designer", "handoff", "user-research", "design-critique",
            "design-system-management", "ux-writing", "accessibility-review", "design-handoff",
            "frontend-design", "impeccable", "design-taste-frontend", "figma-design-context",
        ))
        planner, plan_soul = check_profile("planner", "Planner", (
            "grill-me", "grilling", "legion-planner", "to-spec", "writing-plans", "diagram-design", "design-handoff",
        ))
        if any(state not in plan_soul for state in ("PLANO PRONTO", "DECISÃO PENDENTE", "BLOQUEADO")):
            raise ValueError("Estados de entrega incompletos no Planner.")

        developer, _ = check_profile("developer", "Developer", (
            "legion-developer", "legion-git-specialist", "implement", "tdd", "developer-debugging", "verification-before-completion",
            "figma-design-context", "frontend-design", "impeccable",
        ))
        writer, _ = check_profile("technical-writer", "Technical Writer", (
            "legion-technical-writer", "doc-coauthoring", "writing-for-agents", "diagram-design",
        ))
        qa, _ = check_profile("qa-engineer", "QA Engineer", (
            "legion-qa-engineer", "qa-report", "webapp-testing", "systematic-debugging",
            "verification-before-completion", "accessibility-review", "impeccable",
        ))
        reviewer, _ = check_profile("reviewer", "Reviewer", (
            "legion-reviewer", "code-review", "differential-review", "verification-before-completion",
            "software-design-principles",
        ))
        if not (project / "skills/detox-skill/SKILL.md").is_file():
            raise ValueError("Procedimento opcional de Detox ausente do pacote.")
        for bot in bots:
            if bot["herdar_mcp"] or ("GitHub" in bot["mcp"] and not bot.get("github_leitura")):
                raise ValueError(f"{bot['nome']} exige MCPs próprios e GitHub em leitura.")
        if (developer / "skills/systematic-debugging").exists():
            raise ValueError("O diagnóstico em leitura do Researcher conflita com a correção do Developer.")

        def check_states(profile, states):
            path = profile / f"skills/legion-{profile.name}/SKILL.md"
            procedure = path.read_text(encoding="utf-8")
            for state in states:
                if f"**{state}**" not in procedure:
                    raise ValueError(f"Estado ausente em {profile.name}: {state}")

        check_states(developer, (
            "IMPLEMENTADO", "VALIDADO LOCALMENTE", "AGUARDANDO DOCUMENTAÇÃO",
            "PRONTO PARA QA", "CORREÇÃO NECESSÁRIA", "DECISÃO PENDENTE", "BLOQUEADO",
        ))
        check_states(writer, (
            "DOCUMENTAÇÃO PRONTA", "DOCUMENTAÇÃO DISPENSADA", "DIVERGÊNCIA IDENTIFICADA",
            "DECISÃO PENDENTE", "BLOQUEADO",
        ))
        workflow = root / "inicio/orchestrator/skills/legion-orchestrator/SKILL.md"
        coordination = workflow.read_text(encoding="utf-8")
        for profile, verdicts in (
            (designer, ("PROPOSTA PRONTA", "DECISÃO PENDENTE", "DESIGN CONFORME",
                        "AJUSTE DE DESIGN NECESSÁRIO", "DESIGN BLOQUEADO")),
            (qa, ("QA APROVADO", "QA REPROVADO", "QA BLOQUEADO", "QA PARCIAL", "RETESTE NECESSÁRIO")),
            (reviewer, ("SEM BLOQUEIOS", "COM BLOQUEIOS", "REVIEW BLOQUEADO", "REVISÃO NECESSÁRIA")),
        ):
            check_states(profile, verdicts)
            for verdict in verdicts:
                if verdict not in coordination:
                    raise ValueError(f"Parecer ausente no Orchestrator: {verdict}")
        requirements = ("documentação integrada ou dispensa justificada", "**QA APROVADO**",
                        "**SEM BLOQUEIOS**", "**DESIGN CONFORME** quando", "checks obrigatórios aprovados", "mesma revisão final")
        if not any(all(item in line for item in requirements) for line in coordination.splitlines()):
            raise ValueError("Regra de conclusão da entrega incompleta no Orchestrator.")
        report = (qa / "skills/qa-report/SKILL.md").read_text(encoding="utf-8")
        for status in ("PASSOU", "FALHOU", "BLOQUEADO", "NÃO EXECUTADO"):
            if f"**{status}**" not in report:
                raise ValueError(f"Resultado de cenário ausente no QA: {status}")

        for profile in (planner, writer):
            diagram = profile / "skills/diagram-design"
            instructions = (diagram / "SKILL.md").read_text(encoding="utf-8")
            # A versão anterior continha os dois guias no próprio Markdown.
            guides = ("references/drawing-checklist.md", "references/visual-type-guide.md")
            for name in ("LICENSE", "assets/template.html", "scripts/verify_geometry.py",
                         "scripts/self_check.py", "references/type-flowchart.md",
                         "references/presets/blueprint.md", *(g for g in guides if g in instructions)):
                if not (diagram / name).is_file():
                    raise ValueError(f"Recurso de diagrama ausente em {profile.name}: {name}")
            for name in ("scripts/report_issue.py", "references/reporting.md"):
                if (diagram / name).exists() or name in instructions:
                    raise ValueError(f"Recurso externo de envio de issues em {profile.name}: {name}")

        install("--gerar", str(root / "perfis"))
        install()
        if list(registry.glob("*/SOUL.md")):
            raise ValueError("A simulação alterou os perfis.")
        install("--aplicar")
        print(install("--verificar"), end="")
        install("--aplicar")
        if len(list(root.glob("backup-orca-*"))) != 1:
            raise ValueError("A reaplicação não foi idempotente.")
        communication = Path("skills/legion-communication/SKILL.md")
        for i, bot in enumerate(bots):
            generated = root / "perfis" / bot["chave"]
            soul = (generated / "SOUL.md").read_text(encoding="utf-8")
            if soul.count(data["config"]["comunicacao"]) != 1:
                raise ValueError(f"Regra de comunicação ausente ou repetida em {bot['nome']}.")
            if (bot["skills"].count("legion-communication") != 1
                    or soul.count(communication.as_posix()) != 1
                    or (generated / communication).read_bytes() != (project / communication).read_bytes()):
                raise ValueError(f"Comunicação incompleta em {bot['nome']}.")
            for source in generated.rglob("*"):
                if source.is_file():
                    target = registry / str(i) / source.relative_to(generated)
                    if target.read_bytes() != source.read_bytes():
                        raise ValueError(f"Conteúdo instalado diverge de {source}")

        # O diagnóstico precisa distinguir personalização de dependência ausente.
        orchestrator_id = str(next(i for i, b in enumerate(bots) if b["chave"] == "orchestrator"))
        selected = registry / orchestrator_id
        (selected / "SOUL.md").write_text("local", encoding="utf-8")
        missing = selected / "skills/handoff/SKILL.md"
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

        for i in range(len(bots)):
            (registry / str(i) / communication).unlink()
        install("--skill", "legion-communication", "--aplicar")
        install("--skill", "legion-communication", "--verificar")
        if missing.exists() or (selected / "SOUL.md").read_text(encoding="utf-8") != "local":
            raise ValueError("A atualização da comunicação alterou outro recurso.")

        for helper in ("diagnostico.md", "rota.py", "painel.md", "painel.py", "painel.html"):
            (selected / "skills/legion-orchestrator" / helper).unlink()
        install("--skill", "legion-orchestrator", "--aplicar")
        install("--skill", "legion-orchestrator", "--verificar")
        if missing.exists() or (selected / "SOUL.md").read_text(encoding="utf-8") != "local":
            raise ValueError("A atualização do coordenador alterou outro recurso.")

        # Atualize só a skill em dois perfis personalizados, inclusive arquivos auxiliares.
        diagrams = [registry / str(i) for i, b in enumerate(bots) if "diagram-design" in b["skills"]]
        if len(diagrams) != 2:
            raise ValueError("Diagram Design deve estar no Planner e no Technical Writer.")
        for profile in diagrams:
            (profile / "SOUL.md").write_text("personalizado", encoding="utf-8")
            (profile / "skills/diagram-design/assets/template.html").unlink()
        install("--skill", "diagram-design", "--aplicar")
        install("--skill", "diagram-design", "--verificar")
        for profile in diagrams:
            if (profile / "SOUL.md").read_text(encoding="utf-8") != "personalizado":
                raise ValueError("A atualização isolada da skill alterou a Alma.")

        # Uma equipe anterior continua instalável, mas uma seleção explícita exige o cadastro.
        registry = create_registry(root / "equipe-anterior")
        designer_id = next(str(i) for i, b in enumerate(bots) if b["chave"] == "product-designer")
        (registry / designer_id / "bot.json").unlink()
        install("--aplicar")
        install("--verificar")
        install("--skill", "design-handoff", "--verificar")
        try:
            install("--bot", "Product Designer", "--verificar")
        except subprocess.CalledProcessError as exc:
            if exc.returncode != 1 or "cadastre" not in exc.output:
                raise
        else:
            raise ValueError("O diagnóstico ignorou a seleção explícita do Product Designer.")

        # Teste uma importação independente dos provedores e MCPs de referência.
        for bot in bots:
            bot.update(agente="local", modelo=None, esforco=None, mcp=[], herdar_mcp=False)
        registry = create_registry(root / "bots-locais")
        data["config"].update(grupo="Equipe de teste", workspace="~/Pasta de teste",
                              comunicacao="Começo pelo resultado do teste.")
        (project / "config.json").write_text(json.dumps(data), encoding="utf-8")
        install("--aplicar")
        install("--verificar")
        adapted = (registry / orchestrator_id / "SOUL.md").read_text(encoding="utf-8")
        if str(root / "Pasta de teste") not in adapted or "Equipe de teste" not in adapted:
            raise ValueError("O Orchestrator não usou o grupo e o workspace personalizados.")
        adapted = (registry / orchestrator_id / "skills/legion-orchestrator/diagnostico.md").read_text(encoding="utf-8")
        for bot in bots:
            row = f"| {bot['nome']} | local | padrão | padrão | {', '.join(bot['skills'])} | nenhum | não |"
            if row not in adapted:
                raise ValueError(f"Diagnóstico incorreto sem MCPs para {bot['nome']}.")
        for soul in registry.glob("*/SOUL.md"):
            if soul.read_text(encoding="utf-8").count(data["config"]["comunicacao"]) != 1:
                raise ValueError(f"Regra de comunicação personalizada incorreta em {soul}.")


def release_notes(sha, base, version, digest):
    """Usa a mesma revisão do ZIP. A base explícita delimita a mudança do PR."""
    if base:
        parent = git("rev-parse", "--verify", "--end-of-options", f"{base}^{{commit}}")
    else:
        # Uma cópia rasa sem pai ainda pode gerar o ZIP local com o rodapé.
        history = git("rev-list", "-1", "--parents", sha).split()
        parent = history[1] if len(history) > 1 else sha
    added = git("diff", "--no-renames", "--diff-filter=A", "--name-only", "-z",
                parent, sha, "--", ":(glob)releases/*.md")
    files = added.rstrip("\0").split("\0") if added else []
    if len(files) > 1 or (base and not files):
        raise ValueError("Adicione uma única nota nova em releases/<assunto>.md para este PR.")
    body = ""
    if files:
        note = git("show", f"{sha}:{files[0]}")
        sections = note.split("\n### Como atualizar\n")
        if (len(sections) != 2 or not re.match(r"^## \S[^\n]*\n\n\S", sections[0])
                or not sections[1].strip()):
            raise ValueError(f"Confira título, resumo e seção '### Como atualizar' em {files[0]}.")
        body = note + "\n\n"
    repo = os.environ.get("GITHUB_REPOSITORY", "elourenco/legion-orca-bots")
    footer = git("show", f"{sha}:scripts/notas.md")
    footer = footer.replace("@REPO@", f"https://github.com/{repo}")
    return body + footer.replace("@TAG@", version).replace("@SHA256@", digest) + "\n"


def build(version, ref, output, base=None):
    sha = git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}")
    plugin_tag = manifest_tag(sha)
    version = version or plugin_tag
    if not version or not TAG.fullmatch(version):
        raise ValueError("Use uma versão no formato vX.Y.Z.")
    if plugin_tag and version not in (plugin_tag, "v0.0.0"):
        raise ValueError(f"A versão {version} diverge de {MANIFEST} em {sha} ({plugin_tag}).")
    if plugin_tag:
        check_binaries(sha)
    files = (*FILES, *plugin_files(sha)) if plugin_tag else FILES
    folder = f"legion-orca-bots-{version}"
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"{folder}.zip"
    subprocess.run(
        ["git", "archive", "--format=zip", "-9", f"--prefix={folder}/",
         f"--output={archive.resolve()}", sha, "--", *files],
        cwd=ROOT, check=True, env={**os.environ, "TZ": "UTC"},
    )
    validate(archive, folder, plugin_tag)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(f"{digest}  {archive.name}\n", encoding="ascii")
    notes = release_notes(sha, base, version, digest)
    (output / "notas.md").write_text(notes, encoding="utf-8")
    print(f"{archive} ({sha})\nSHA-256 {digest}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("version", nargs="?", help="versão do ZIP (padrão: versão do manifesto)")
    cli.add_argument("--ref", default="HEAD")
    cli.add_argument("--base", help="revisão anterior ao PR, exige uma nova nota de versão")
    cli.add_argument("--output", type=Path, default=ROOT / "dist")
    args = cli.parse_args()
    build(args.version, args.ref, args.output, args.base)
