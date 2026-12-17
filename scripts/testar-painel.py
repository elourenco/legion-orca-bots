import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path


RAIZ = Path(__file__).resolve().parents[1]
ORCA_VISUAL = re.compile(r'::orca-visual\{file="([^"\r\n]+\.html)"')
SCRIPT = re.compile(r"<script\b", re.IGNORECASE)


class TextoHTML(HTMLParser):
    OCULTOS = {"head", "style", "template"}
    SEM_FECHAMENTO = {
        "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
        "meta", "param", "source", "track", "wbr",
    }

    def __init__(self):
        super().__init__()
        self.partes = []
        self.blocos_ocultos = []

    def handle_starttag(self, tag, attrs):
        if tag in self.SEM_FECHAMENTO:
            return
        if tag in self.OCULTOS or "hidden" in dict(attrs) or tag in self.blocos_ocultos:
            self.blocos_ocultos.append(tag)

    def handle_endtag(self, tag):
        if self.blocos_ocultos and self.blocos_ocultos[-1] == tag:
            self.blocos_ocultos.pop()

    def handle_data(self, data):
        if not self.blocos_ocultos:
            self.partes.append(data)


def evento(numero, texto, kind="bot", bot_id="lead", chat_id="chat"):
    return {
        "id": f"e{numero}",
        "at": 1797478873497 + numero,
        "actor": {"kind": kind, "botId": bot_id, "chatId": chat_id},
        "kind": "commented",
        "data": {"text": texto},
    }


def resposta(*eventos, numero=39):
    ultimo = max(eventos, key=lambda e: int(e["id"][1:]))
    return {
        "ok": True,
        "result": {
            "item": {
                "number": numero,
                "owner": {"botId": "lead"},
                "chat": {"id": "chat"},
                "lastEventId": ultimo["id"],
            },
            "events": [{"id": "e1", "kind": "made"}, *eventos],
        },
    }


class PainelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        perfis = tempfile.TemporaryDirectory()
        cls.addClassCleanup(perfis.cleanup)
        pasta = Path(perfis.name) / "perfis"
        subprocess.run(
            [sys.executable, str(RAIZ / "instalar.py"), "--bot", "Orchestrator", "--gerar", str(pasta)],
            check=True, stdout=subprocess.DEVNULL,
        )
        cls.painel = pasta / "orchestrator/skills/legion-orchestrator/painel.py"

    def setUp(self):
        temporario = tempfile.TemporaryDirectory()
        self.addCleanup(temporario.cleanup)
        self.scratch = Path(temporario.name)

    def executar(self, entrada, com_scratch=True):
        ambiente = os.environ.copy()
        ambiente.pop("ORCA_CHAT_SCRATCH_DIR", None)
        if com_scratch:
            ambiente["ORCA_CHAT_SCRATCH_DIR"] = str(self.scratch)
        return subprocess.run(
            [sys.executable, str(self.painel), "39"],
            input=entrada if isinstance(entrada, str) else json.dumps(entrada),
            encoding="utf-8",
            capture_output=True,
            env=ambiente,
            timeout=10,
        )

    def arquivo_publicado(self, resultado):
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        nomes = ORCA_VISUAL.findall(resultado.stdout)
        self.assertEqual(len(nomes), 1, resultado.stdout)
        nome = Path(nomes[0])
        self.assertEqual(nome, Path(nome.name), resultado.stdout)
        arquivo = self.scratch / nome
        self.assertTrue(arquivo.is_file(), resultado.stdout)
        return arquivo

    def html_estatico(self, arquivo):
        html = arquivo.read_text(encoding="utf-8")
        primeiro_script = SCRIPT.search(html)
        self.assertIsNotNone(primeiro_script, "Script de navegação ausente")
        estatico = html[:primeiro_script.start()]
        parser = TextoHTML()
        parser.feed(estatico)
        parser.close()
        return html, " ".join(parser.partes)

    def test_reduz_marcos_em_ordem_numerica_e_ignora_autores_incorretos(self):
        anterior = evento(
            9,
            "Marco · Marco anterior\nAção · Aguardamos retorno\n"
            "Frente · Portal | Em validação\nRevisão · Portal sha9",
        )
        atual = evento(
            10,
            "Marco · Correção testada\nPróximo · QA repete testes\n"
            "Frente · Portal | Validação concluída\n"
            "QA · Portal sha9 | QA APROVADO\nReview · Portal sha9 | SEM BLOQUEIOS",
        )
        atual["at"] = anterior["at"] - 1
        entrada = resposta(
            evento(14, "Marco · Humano indevido", kind="human"),
            evento(13, "Marco · Chat indevido", chat_id="outro-chat"),
            evento(12, "Marco · Bot indevido", bot_id="outro-bot"),
            evento(11, "Comentário avulso\nMarco · Marcador fora da primeira linha"),
            atual,
            anterior,
        )
        html, estatico = self.html_estatico(self.arquivo_publicado(self.executar(entrada)))
        for esperado in (
            "Correção testada", "Aguardamos retorno", "QA repete testes",
            "Portal", "Validação concluída", "sha9", "QA APROVADO", "SEM BLOQUEIOS",
        ):
            self.assertIn(esperado, estatico)
        self.assertNotIn("Em validação", estatico)
        for ignorado in ("Humano indevido", "Chat indevido", "Bot indevido", "Marcador fora"):
            self.assertNotIn(ignorado, html)

    def test_reinicio_pareceres_e_rejeicao_de_parecer_atrasado(self):
        base = evento(
            3,
            "Marco · Primeira revisão\nRevisão · API abc + app def\n"
            "QA · API abc + app def | QA obsoleto\n"
            "Review · API abc + app def | Review obsoleto",
        )
        nova_revisao = evento(4, "Marco · Segunda revisão\nRevisão · API xyz + app rst")
        qa_atual = evento(5, "Marco · QA da revisão atual\nQA · API xyz + app rst | QA APROVADO")
        atrasado = evento(
            6,
            "Marco · Parecer recebido\nQA · API abc + app def | QA atrasado\n"
            "Review · API abc + app def | Review atrasado",
        )
        for eventos in ((nova_revisao, base), (atrasado, qa_atual, nova_revisao, base)):
            with self.subTest(ultimo=eventos[0]["id"]):
                arquivo = self.arquivo_publicado(self.executar(resposta(*eventos)))
                _, estatico = self.html_estatico(arquivo)
                self.assertIn("API xyz + app rst", estatico)
                if len(eventos) == 4:
                    self.assertIn("QA APROVADO", estatico)
                for antigo in ("QA obsoleto", "Review obsoleto", "QA atrasado", "Review atrasado"):
                    self.assertNotIn(antigo, estatico)

    def test_publicacoes_concorrentes_escaping_e_stdout(self):
        carga = '<script id="segredo-sintetico">alert(39)</script>'
        entradas = (
            resposta(evento(3, f"Marco · Texto literal {carga}")),
            resposta(evento(3, "Marco · Segundo painel exclusivo")),
        )
        with ThreadPoolExecutor(max_workers=2) as executor:
            primeiro, segundo = executor.map(self.executar, entradas)
        arquivo_primeiro = self.arquivo_publicado(primeiro)
        arquivo_segundo = self.arquivo_publicado(segundo)
        self.assertNotEqual(arquivo_primeiro, arquivo_segundo)
        self.assertEqual(set(self.scratch.iterdir()), {arquivo_primeiro, arquivo_segundo})
        html, estatico = self.html_estatico(arquivo_primeiro)
        self.assertIn(carga, estatico)
        self.assertNotIn(carga, html)
        _, estatico_segundo = self.html_estatico(arquivo_segundo)
        self.assertIn("Segundo painel exclusivo", estatico_segundo)
        self.assertNotIn("segredo-sintetico", primeiro.stdout + segundo.stdout)
        self.assertNotIn(str(self.scratch), primeiro.stdout + segundo.stdout)

    def test_janela_preserva_estado_e_baixa_pendencias(self):
        inicio = evento(2, "Marco · Início\nAção · Aprovar escopo\nFrente · API | Ativa")
        meio = [evento(i, f"Marco · Mudança {i}") for i in range(3, 24)]
        fim = evento(24, "Marco · Aprovado\nAção · -\nPróximo · Dev implementa")
        entrada = resposta(inicio, *meio, fim, fim)
        html, atual = self.html_estatico(self.arquivo_publicado(self.executar(entrada)))
        self.assertIn("Ativa", atual)
        self.assertNotIn("Aprovar escopo", atual)
        self.assertIn("Aprovar escopo", html)
        self.assertIn("20 de 23", html)
        self.assertNotIn("Mudança 3", html)

    def test_rejeicoes_sem_publicacao_ou_arquivo_parcial(self):
        valido = evento(3, "Marco · Correção testada")
        incompleto = resposta(valido)
        incompleto["result"]["item"]["lastEventId"] = "e4"
        parcial = resposta(valido)
        parcial["result"]["events"].pop(0)
        casos = (
            ("resposta humana posterior", resposta(valido, evento(4, "Sim", kind="owner")), True),
            ("consulta parcial", parcial, True),
            ("conflito", resposta(valido, evento(3, "Marco · Outro")), True),
            ("limite do Orca", resposta(evento(3, "Marco · " + "á" * 262144)), True),
            ("campo inválido", resposta(evento(3, "Marco · Início\nReview · sem chave")), True),
            ("sem scratch", resposta(valido), False),
            ("sem marcos", resposta(evento(3, "Comentário avulso")), True),
            ("item divergente", resposta(valido, numero=40), True),
            ("último evento ausente", incompleto, True),
            ("JSON truncado", '{"ok":true,"result":', True),
        )
        for nome, entrada, com_scratch in casos:
            with self.subTest(caso=nome):
                resultado = self.executar(entrada, com_scratch)
                self.assertNotEqual(resultado.returncode, 0)
                self.assertEqual(resultado.stdout.strip(), "")
                self.assertEqual(list(self.scratch.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
