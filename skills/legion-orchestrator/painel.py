"""Cria uma visualização local dos marcos do Lead a partir de bot item show --json."""
import argparse
from collections import deque
from datetime import datetime
from html import escape
import json
import os
from pathlib import Path
import re
from string import Template
import sys
import tempfile

MAX_BYTES = 512 * 1024
PARECERES = ("QA", "Review", "Design", "CI")
CAMPOS = ("Ação", "Próximo", "Dependência", "Revisão", "Decisão")


def numero(evento):
    if not re.fullmatch(r"e[0-9]+", evento["id"]):
        raise ValueError("Evento sem sequência.")
    return int(evento["id"][1:])


def aplicar(linhas, estado, frentes, pareceres):
    resultados = []
    for linha in linhas:
        campo, _, valor = linha.partition(" · ")
        valor = valor.strip()
        if not valor:
            raise ValueError("Campo vazio no marco.")
        if campo in CAMPOS:
            if campo == "Revisão" and valor != estado.get(campo):
                pareceres.clear()
            if valor == "-":
                estado.pop(campo, None)
            else:
                estado[campo] = valor
        elif campo == "Frente" or campo in PARECERES:
            chave, _, texto = valor.partition(" | ")
            if not chave.strip() or not texto.strip():
                raise ValueError("Falta chave ou resultado.")
            if campo == "Frente":
                if texto == "-":
                    frentes.pop(chave, None)
                else:
                    frentes[chave] = texto
            else:
                resultados.append((campo, chave, texto))
        else:
            raise ValueError("Campo desconhecido no marco.")
    for papel, revisao, texto in resultados:
        if revisao != estado.get("Revisão"):
            continue  # Um parecer atrasado não vale para a revisão ativa.
        pareceres[papel] = texto


def lista(pares):
    return "<dl>" + "".join(
        f"<div><dt>{escape(nome)}</dt><dd>{escape(valor)}</dd></div>"
        for nome, valor in pares
    ) + "</dl>"


def resumo(estado, frentes, pareceres):
    partes = []
    for campo in ("Ação", "Próximo", "Dependência", "Decisão"):
        if campo in estado:
            titulo = "Sua ação" if campo == "Ação" else campo
            classe = "campo acao" if campo == "Ação" else "campo"
            partes.append(f'<p class="{classe}"><strong>{titulo}</strong>{escape(estado[campo])}</p>')
    if frentes:
        partes.append("<h3>Frentes</h3>" + lista(frentes.items()))
    if "Revisão" in estado:
        resultados = [(p, pareceres[p]) for p in PARECERES if p in pareceres]
        partes.append("<details open><summary>Pareceres por revisão</summary>" +
                      lista([("Revisão", estado["Revisão"])] + resultados) +
                      ("" if resultados else "<p>Sem parecer nesta revisão.</p>") + "</details>")
    return "".join(partes)


def historico(resposta, item_id):
    """Projeção comum ao painel inline e ao plugin, sem comentários livres."""
    if resposta.get("ok") is not True:
        raise ValueError("Consulta do item incompleta.")
    item = resposta["result"]["item"]
    dono, chat = item["owner"]["botId"], item["chat"]["id"]
    if item["number"] != item_id or not dono or not chat:
        raise ValueError("Item ou contexto divergente.")
    eventos = sorted(resposta["result"]["events"], key=numero)
    if not eventos or eventos[0]["kind"] != "made" or eventos[-1]["id"] != item["lastEventId"]:
        raise ValueError("Histórico incompleto.")
    estado, frentes, pareceres = {}, {}, {}
    marcos = deque(maxlen=20)
    anterior = None
    total = 0
    for evento in eventos:
        if anterior and numero(anterior) == numero(evento):
            if anterior != evento:
                raise ValueError("Eventos conflitantes.")
            continue
        anterior = evento
        if evento["kind"] != "commented":
            continue
        autor = evento["actor"]
        if (autor["kind"] != "bot" or autor.get("botId") != dono or autor.get("chatId") != chat):
            continue
        texto = evento["data"].get("text", "")
        if not texto.startswith("Marco · "):
            continue
        linhas = texto.strip().splitlines()
        titulo = linhas[0][len("Marco · "):].strip()
        if not titulo:
            raise ValueError("Marco sem título.")
        aplicar(linhas[1:], estado, frentes, pareceres)
        marcos.append({
            "id": evento["id"], "at": evento["at"], "titulo": titulo,
            "estado": estado.copy(), "frentes": list(frentes.items()), "pareceres": pareceres.copy(),
        })
        total += 1
    if not marcos:
        return {"marcos": [], "total": 0, "posteriores": False}
    posteriores = [e for e in eventos if numero(e) > int(marcos[-1]["id"][1:])]
    if any(e.get("actor", {}).get("kind") == "owner" for e in posteriores):
        raise ValueError("Confira a resposta humana antes de exibir o painel.")
    return {"marcos": list(reversed(marcos)), "total": total, "posteriores": bool(posteriores)}


def renderizar(resposta, item_id):
    dados = historico(resposta, item_id)
    marcos, total = dados["marcos"], dados["total"]
    if not marcos:
        raise ValueError("Sem marcos compatíveis do Lead neste chat.")
    botoes, quadros = [], []
    for indice, marco in enumerate(marcos):
        chave, titulo = marco["id"], escape(marco["titulo"])
        hora = datetime.fromtimestamp(marco["at"] / 1000).astimezone()
        if indice == 0:
            ultima_hora = hora
        corpo = resumo(marco["estado"], dict(marco["frentes"]), marco["pareceres"])
        rotulo = hora.strftime("%d/%m · %H:%M")
        botoes.append(
            f'<button type="button" aria-controls="{chave}" aria-pressed="{str(not indice).lower()}">'
            f'<time>{rotulo}</time>{titulo}</button>'
        )
        quadros.append(
            f'<article id="{chave}"{" hidden" if indice else ""}>'
            f'<small>{rotulo} · {chave}</small><h2>{titulo}</h2>{corpo}</article>'
        )
    aviso = "Há atividade posterior ao último marco. Consulte o item." if dados["posteriores"] else ""
    return Template(Path(__file__).with_name("painel.html").read_text(encoding="utf-8")).substitute(
        item=item_id, hora=ultima_hora.strftime("%d/%m/%Y · %H:%M %z"), aviso=aviso,
        atual=quadros[0], anteriores="".join(quadros[1:]), botoes="".join(botoes),
        contagem=f"{len(marcos)} de {total}" if total > len(marcos) else str(total),
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("item", type=int)
    cli.add_argument("--json", action="store_true", help="retorna os marcos em stdout sem criar um visual")
    args = cli.parse_args()
    if args.json and args.item > 0:
        dados = json.dumps(historico(json.load(sys.stdin.buffer), args.item), ensure_ascii=False).encode()
        if len(dados) >= MAX_BYTES:
            raise ValueError("Histórico acima do limite do painel.")
        sys.stdout.buffer.write(dados)
        return
    pasta = Path(os.environ.get("ORCA_CHAT_SCRATCH_DIR", ""))
    if args.item < 1 or not pasta.is_absolute() or not pasta.is_dir():
        raise ValueError("Item ou diretório de visualizações indisponível.")
    html = renderizar(json.load(sys.stdin.buffer), args.item).encode("utf-8")
    if len(html) >= MAX_BYTES:
        raise ValueError("Painel acima do limite do Orca.")
    arquivo = tempfile.NamedTemporaryFile(prefix="legion-", suffix=".html", dir=pasta, delete=False)
    try:
        with arquivo:
            arquivo.write(html)
    except OSError:
        Path(arquivo.name).unlink(missing_ok=True)
        raise
    print(f'::orca-visual{{file="{Path(arquivo.name).name}" title="Progresso do item {args.item}"}}')


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
        sys.exit("Painel indisponível. Confira o item completo, marcos, pasta do chat e limite de 512 KiB.")
