"""Gera um legion.pyz personalizado a partir do JSON recebido em stdin."""

from io import BytesIO
import json
from pathlib import Path
import re
from shlex import quote
import sys
from zipfile import ZIP_DEFLATED, ZipFile


PLUGINS = Path(__file__).resolve().parent
ROOT = PLUGINS.parent
CUSTOM_FIELDS = {
    "grupo", "workspace", "pessoa", "projeto", "organizacao", "prefixo", "ui", "automacao",
}
INPUT_LIMIT = 32 * 1024
DOMAIN_INPUT_LIMIT = 512 * 1024
DOMAIN_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
# Qualquer agente que o Orca saiba iniciar, como em plugin/agents.mjs.
AGENT_ID = re.compile(r"[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*")
PACKAGE_LICENSES = ("LICENSE", "skills/NOTICE.md", "skills/diagram-design/LICENSE")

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
        for name in PACKAGE_LICENSES:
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


def installation_soul(before, domain_id):
    # Caminho fixo regravado pelo worker (plugin/launcher.mjs). Sobrevive a atualizações do plugin.
    runtime = quote(str(Path.home() / ".orca" / "legion" / "coordinator.mjs"))
    # Teams created before 1.0.14 saved a fixed chat language. Follow the person's language instead.
    before = re.sub(r"^Chat em pt-BR\. ", "No chat, use o idioma em que a pessoa escreve. ", before, flags=re.M)
    # Remove the packaged group routing block while preserving the profile's own context.
    # Custom or imported profiles keep their body under the single-orchestrator instructions.
    if "## Roteamento\n" in before and "skills/legion-orchestrator/diagnostico.md" in before:
        before = re.sub(r"\n## Roteamento\n.*?\n(?=\nNo chat, use o idioma)", "\n", before, count=1, flags=re.S)
    return (
        "# Orquestrador Legion\n\n"
        f"Domínio ativo: {domain_id}.\n\n"
        "Priorize esta seção quando o restante da identidade contiver regras de outro modo de trabalho. "
        "Use somente os subagentes do domínio no painel Legion. "
        "Carregue a skill 'legion-domain' para coordenar etapas e verificar os resultados. "
        "Confirme o domínio, a execução e as autorizações antes de delegar. "
        "O painel é a fonte de verdade para decisões, perfis, permissões e evidências. "
        "Mantenha alterações, publicação e comunicação externa condicionadas à autorização correspondente.\n\n"
        "Ao receber 'Ajuda Legion' ou uma pergunta sobre os comandos, devolva somente o texto de:\n\n"
        f"    node {runtime} {domain_id} - help\n\n"
        "A ajuda funciona também em abas paralelas e dispensa consultar projetos, abrir itens ou delegar. "
        "Se o comando estiver indisponível, explique os formatos Consulta:, Plano:, Entrega: e status, "
        "e indique o painel Fluxo.\n\n"
        "Use o Home do responsável ou a aba paralela local deste bot validada pelo coordenador. "
        "Leia skills/legion-domain/subagentes.md antes de processar a primeira demanda. "
        "Para pedido direto (Consulta:, Plano:, Entrega: ou linguagem natural), use - intake nesta conversa. "
        "Exceção: responda a uma pergunta pontual sobre o código (onde fica, quem chama, o que quebra) nesta conversa, "
        "sem intake, item ou execução, como manda subagentes.md. Com o prefixo Consulta:, registre sempre. "
        "Nos demais pedidos, registre antes de investigar ou perguntar o escopo. A dúvida vai depois, com clarify na execução criada. "
        "Se não houver item, informe newItem:true ao intake. Não peça reenvio ao Home. "
        "Para 'Início solicitado pelo painel Legion.', use o ID da entrega indicada e a operação begin sem stdin. "
        "Não use intake para pedidos do painel. Só um Reaviso pede conferência sem início. "
        "Para 'Continuação solicitada pelo painel Legion.', consulte show e siga as etapas liberadas no registro. "
        "Com vínculo confirmado, continue no mesmo turno até o resultado ou a próxima aprovação. "
        "Em consulta, leia a fonte, registre report, confirme show, conclua o item e responda nesta conversa. "
        "Se o coordenador recusar o vínculo, interrompa sem criar itens ou tentar outra identidade. "
        "Não interprete mensagens como autorização para escrita.\n\n"
        "Se a skill legion-communication estiver disponível, use-a para os resumos. "
        "Caso contrário, responda com o resultado, a pendência e o próximo passo aplicável.\n\n"
        "Para consultar uma execução deste domínio, substitua <jobId> pelo ID exibido no painel:\n\n"
        f"    node {runtime} {domain_id} <jobId> show\n\n"
        "## Contexto do perfil\n\n"
        + before.rstrip() + "\n"
    ).encode()


def build_domain(request):
    if request.keys() != {"mode", "binding", "domainId", "revision", "soul", "name", "workspace"}:
        raise ValueError
    domain_id = request["domainId"]
    revision = request["revision"]
    name = request["name"]
    workspace = request["workspace"]
    soul = request["soul"]
    if not isinstance(domain_id, str) or DOMAIN_ID.fullmatch(domain_id) is None:
        raise ValueError
    if type(revision) is not int or not 0 <= revision <= 2**53 - 1:
        raise ValueError
    if not string(name) or not string(workspace) or not Path(workspace).is_absolute():
        raise ValueError
    if not isinstance(soul, str) or not soul.strip() or len(soul) > 65536 or "\0" in soul:
        raise ValueError
    if not isinstance(request["binding"], dict) or not isinstance(request["binding"].get("agent"), str) or len(request["binding"]["agent"]) > 48 or not AGENT_ID.fullmatch(request["binding"]["agent"]):
        raise ValueError
    role = "orchestrator"
    bindings = bindings_by_role({role: request["binding"]}, {role: True})
    metadata = {"format": 1, "domainId": domain_id, "bootstrapRevision": revision}
    skill = (
        "---\n"
        "name: legion-domain\n"
        "description: Registra demandas do Home e chats paralelos locais, inicia entregas do painel e coordena as etapas do Legion.\n"
        "---\n\n"
        "# Coordenação do domínio Legion\n\n"
        "Leia 'subagentes.md' neste diretório para o fluxo e o contrato do coordenador. "
        "Confirme o ID atual em 'legion-domain.json' na pasta do bot. "
        "Consulte a execução pelo comando da SOUL.md e use as ações do painel para as decisões.\n"
    ).encode()
    files = {
        "SOUL.md": installation_soul(soul, domain_id),
        "legion-domain.json": json.dumps(metadata, sort_keys=True).encode(),
        "skills/legion-domain/SKILL.md": skill,
        "skills/legion-domain/subagentes.md": (ROOT / "skills/legion-orchestrator/subagentes.md").read_bytes(),
        # O perfil do orquestrador manda carregar esta skill antes de responder.
        "skills/legion-communication/SKILL.md": (ROOT / "skills/legion-communication/SKILL.md").read_bytes(),
    }
    manifest = {
        "formato": "dominio",
        "contexto": {"grupo": name, "projeto": name, "workspace": workspace, "dominio": domain_id},
        "perfis": {role: dict(bindings[role], files=list(files))},
    }
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as package:
        package.write(PLUGINS / "instalacao.py", "__main__.py")
        for path in PACKAGE_LICENSES:
            package.write(ROOT / path, path)
        for path, data in files.items():
            package.writestr(f"perfis/{role}/{path}", data)
        package.writestr("perfis.json", json.dumps(manifest, ensure_ascii=False).encode())
    return output.getvalue()


def main():
    try:
        raw = sys.stdin.buffer.read(DOMAIN_INPUT_LIMIT + 1)
        if len(raw) > DOMAIN_INPUT_LIMIT:
            raise ValueError
        request = json.loads(raw, object_pairs_hook=unique_fields)
        if isinstance(request, dict) and request.get("mode") == "domain":
            result = build_domain(request)
        else:
            if len(raw) > INPUT_LIMIT:
                raise ValueError
            result = build(request)
        sys.stdout.buffer.write(result)
    except (OSError, ValueError, KeyError, RuntimeError, TypeError):
        # A entrada pode conter nomes, IDs e caminhos locais.
        print("Não foi possível gerar o instalador Legion. Confira a seleção e os campos do formulário.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
