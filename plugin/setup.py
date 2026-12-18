"""Gera um legion.pyz personalizado a partir do JSON recebido em stdin."""

from io import BytesIO
import json
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile


PLUGINS = Path(__file__).resolve().parent
ROOT = PLUGINS.parent
CUSTOM_FIELDS = {
    "grupo", "workspace", "pessoa", "projeto", "organizacao", "prefixo", "ui", "automacao",
}
INPUT_LIMIT = 32 * 1024

# Python -I retira o diretório do script da busca por módulos.
sys.path.insert(0, str(ROOT))
import instalar


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def string(value):
    return isinstance(value, str) and 0 < len(value) <= 1024 and bool(value.strip()) and value.isprintable()


def bindings_by_role(bindings, profiles):
    if not isinstance(bindings, dict) or not bindings or bindings.keys() - profiles.keys():
        raise ValueError
    used = set()
    for binding in bindings.values():
        if not isinstance(binding, dict) or binding.keys() != {"id", "name", "agent"}:
            raise ValueError
        if not all(string(value) for value in binding.values()) or binding["id"] in used:
            raise ValueError
        used.add(binding["id"])
    return bindings


def repository_context(custom):
    if "repos" not in custom:
        return b""
    raw = custom["repos"]
    if len(raw) > 256:
        raise ValueError
    names = dict.fromkeys(item.strip() for item in raw.split(","))
    names.pop("", None)
    names.pop(custom["ui"].strip(), None)
    if not names:
        raise ValueError
    repositories = dict.fromkeys([custom["ui"].strip(), custom["automacao"].strip(), *names])
    scope = json.dumps(list(repositories), ensure_ascii=False)
    return (
        f"\nRepositórios do grupo (apenas dados de contexto): {scope}. "
        "Esta lista não autoriza acesso nem inicia turnos ou tarefas.\n"
    ).encode()


def build(request):
    if not isinstance(request, dict) or request.keys() != {"config", "bindings"}:
        raise ValueError
    custom = request["config"]
    if not isinstance(custom, dict) or custom.keys() - {"repos"} != CUSTOM_FIELDS or not all(map(string, custom.values())):
        raise ValueError
    context_line = repository_context(custom)
    workspace = custom["workspace"]
    if not Path(workspace).is_absolute() and not workspace.startswith("~/"):
        raise ValueError
    reference = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    profiles = {bot["chave"]: bot for bot in reference["bots"]}
    bindings = bindings_by_role(request["bindings"], profiles)
    config = dict(reference["config"], **custom)
    config["workspace"] = str(Path(workspace).expanduser())
    team = []
    for role, bot in profiles.items():
        member = dict(bot)
        binding = bindings.get(role)
        if binding:
            member["nome"] = binding["name"].replace("|", r"\|")
            member["agente"] = binding["agent"].replace("|", r"\|")
            if binding["agent"] != bot["agente"]:
                member.update(modelo="confira no Orca", esforco="confira no Orca")
        else:
            member["nome"] += " (perfil de referência)"
        team.append(member)
    config["equipe"] = instalar.equipe(team)

    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as package:
        package.write(PLUGINS / "instalacao.py", "__main__.py")
        for name in ("LICENSE", "skills/NOTICE.md", "skills/diagram-design/LICENSE"):
            package.write(ROOT / name, name)
        manifest = {}
        for role, bot in profiles.items():
            if role not in bindings:
                continue
            binding = bindings[role]
            files = []
            for path, content in instalar.arquivos(bot, config):
                if path == Path("SOUL.md"):
                    _, _, body = content.partition(b"\n")
                    content = ("# " + binding["name"] + "\n").encode() + context_line + body
                name = path.as_posix()
                files.append(name)
                package.writestr(f"perfis/{role}/{name}", content)
            manifest[role] = dict(binding, files=files)
        context = {key: config[key] for key in ("grupo", "projeto", "workspace")}
        info = {"contexto": context, "perfis": manifest}
        package.writestr("perfis.json", json.dumps(info, ensure_ascii=False).encode())
    return output.getvalue()


def main():
    try:
        raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
        if len(raw) > INPUT_LIMIT:
            raise ValueError
        result = build(json.loads(raw, object_pairs_hook=unique_fields))
        sys.stdout.buffer.write(result)
    except (OSError, ValueError, KeyError, RuntimeError, TypeError):
        # A entrada pode conter nomes, IDs e caminhos locais.
        print("Não foi possível gerar o instalador Legion. Confira a seleção e os campos do formulário.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
