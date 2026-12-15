"""Prepara ou aplica os perfis de bots em um Orca local. Python 3.9+."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

BASE = Path(__file__).resolve().parent


def seguro(chave):
    if not re.fullmatch(r"[a-z0-9_-]+", chave):
        raise ValueError(f"Identificador inválido: {chave}")
    return chave


def equipe(bots):
    """Mantém o diagnóstico disponível mesmo sem o ZIP na máquina do bot."""
    linhas = []
    for bot in bots:
        ferramentas = []
        for nome in bot["mcp"]:
            if nome == "GitHub":
                acesso = "leitura" if bot.get("github_leitura", True) else "escrita sob autorização"
                nome = f"GitHub ({acesso})"
            ferramentas.append(nome)
        colunas = [
            bot["nome"], bot["agente"], bot["modelo"] or "padrão", bot["esforco"] or "padrão",
            ", ".join(bot["skills"]), ", ".join(ferramentas) or "nenhum",
            "sim" if bot["herdar_mcp"] else "não",
        ]
        linhas.append("| " + " | ".join(colunas) + " |")
    return "\n".join(linhas)


def arquivos(bot, config):
    pasta = BASE / "bots" / seguro(bot["chave"])
    texto = (pasta / "SOUL.md").read_text(encoding="utf-8")
    texto = re.sub(r"\{\{(\w+)\}\}", lambda m: config[m[1]], texto)
    if "{{" in texto or not texto.startswith("# " + bot["nome"] + "\n"):
        raise ValueError(f"Confira os campos do SOUL.md de {bot['nome']}.")
    yield Path("SOUL.md"), texto.encode()
    for skill in bot["skills"]:
        origem = Path("skills") / seguro(skill)
        for nome in ("SKILL.md", "agents/openai.yaml"):
            f = BASE / origem / nome
            if nome == "SKILL.md" or f.is_file():
                yield origem / nome, f.read_bytes()


def localizar(raiz, nomes):
    encontrados = {}
    if not raiz.is_dir():
        return encontrados
    for pasta in raiz.iterdir():
        meta = pasta / "bot.json"
        if pasta.is_symlink() or meta.is_symlink() or not meta.is_file():
            continue
        dados = json.loads(meta.read_text(encoding="utf-8"))
        nome = dados.get("name")
        if nome not in nomes:
            continue
        if nome in encontrados or not dados.get("id"):
            raise ValueError(f"Registro duplicado ou sem ID para {nome}. Confira {raiz}.")
        encontrados[nome] = (pasta, dados.get("agent"))
    return encontrados


def gravar(destino, conteudo):
    destino.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destino.parent, delete=False) as tmp:
        tmp.write(conteudo)
    try:
        os.replace(tmp.name, destino)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    if destino.read_bytes() != conteudo:
        raise OSError(f"Falha de verificação em {destino}")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    op = cli.add_mutually_exclusive_group()
    op.add_argument("--gerar", type=Path, metavar="PASTA", help="cria uma cópia para leitura manual em uma pasta nova")
    op.add_argument("--aplicar", action="store_true", help="atualiza prompts e skills dos bots já cadastrados")
    op.add_argument("--verificar", action="store_true", help="compara o template com os arquivos instalados")
    cli.add_argument("--bot", help="seleciona um único bot pelo nome")
    cli.add_argument("--raiz", type=Path, default=Path.home() / ".orca" / "bots", help="pasta que contém os diretórios dos bots")
    cli.add_argument("--workspace", help="pasta dos repositórios no destino")
    args = cli.parse_args()
    dados = json.loads((BASE / "config.json").read_text(encoding="utf-8"))
    config = dados["config"]
    if args.workspace:
        config["workspace"] = args.workspace
    for chave, valor in config.items():
        if not isinstance(valor, str) or not valor.strip() or any(c in valor for c in "\r\n\0"):
            cli.error(f"Confira o campo {chave} em config.json.")
    config["workspace"] = str(Path(config["workspace"]).expanduser().resolve())
    bots = [b for b in dados["bots"] if not args.bot or b["nome"] == args.bot]
    nomes = {b["nome"] for b in bots}
    if not bots or len(nomes) != len(bots) or len({b['chave'] for b in bots}) != len(bots):
        cli.error("Confira os nomes e as chaves dos bots em config.json.")
    if any(b["chave"] == "orchestrator" for b in bots):
        config["equipe"] = equipe(dados["bots"])
    pacotes = [(b, list(arquivos(b, config))) for b in bots]
    print(f"Grupo {config['grupo']}  |  Projetos em {config['workspace']}")
    if args.gerar:
        destino = args.gerar.expanduser()
        destino.mkdir(parents=True, exist_ok=False)
        for b, itens in pacotes:
            for rel, conteudo in itens:
                gravar(destino / b["chave"] / rel, conteudo)
        print(f"{len(bots)} perfis gerados em {destino}. O Orca permanece como estava.")
        return 0
    raiz = args.raiz.expanduser().resolve()
    achados = localizar(raiz, nomes)
    mudancas = []
    faltam = nomes.difference(achados)
    for bot, itens in pacotes:
        nome = bot["nome"]
        if nome in faltam:
            print(f"{nome} | cadastre no Orca com o agente {bot['agente']}")
            continue
        pasta, agente = achados[nome]
        if agente != bot["agente"]:
            print(f"{nome} | agente local {agente}, referência {bot['agente']}. Mantive a escolha local.")
        quantidade = 0
        for rel, conteudo in itens:
            caminho = pasta / rel
            if caminho.resolve() != caminho or caminho.is_symlink():
                raise ValueError(f"Link simbólico no destino. Confira {caminho}.")
            if caminho.exists() and not caminho.is_file():
                raise ValueError(f"Destino incompatível em {caminho}.")
            if not caminho.is_file() or caminho.read_bytes() != conteudo:
                if args.verificar:
                    estado = "diferente" if caminho.is_file() else "ausente"
                    print(f"{nome} | {estado} | {rel}")
                mudancas.append((caminho, conteudo))
                quantidade += 1
        print(f"{nome} | {pasta.name} | {quantidade} arquivo(s) a atualizar" if quantidade else f"{nome} | OK")
    if not args.aplicar:
        print("Consulta concluída. Nenhum arquivo alterado.")
        return int(args.verificar and bool(faltam or mudancas))
    if faltam:
        cli.error("Faltam registros no Orca. Nenhum arquivo alterado. Para aplicar só um perfil, use --bot.")
    if not mudancas:
        print("Tudo atualizado.")
        return 0
    backup = Path(tempfile.mkdtemp(prefix="backup-orca-", dir=raiz.parent))
    print(f"Backup local em {backup}", flush=True)
    novos = []
    for caminho, _ in mudancas:
        rel = caminho.relative_to(raiz)
        if caminho.exists():
            anterior = backup / rel
            anterior.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(caminho, anterior)
        else:
            novos.append(str(rel))
    (backup / "novos.json").write_text(json.dumps(novos, indent=2), encoding="utf-8")
    for caminho, conteudo in mudancas:
        gravar(caminho, conteudo)
    print(f"{len(mudancas)} arquivo(s) gravados e conferidos. Abra novas conversas no Orca.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError) as erro:
        sys.exit(f"Não foi possível concluir. {erro}")
