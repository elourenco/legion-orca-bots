"""Calcula a sequência de trabalho a partir de fatos verificados. Não executa ações."""
import argparse
import json


def rota(etapa, *, local=False, comportamento=False, integracao=False, critico=False,
         lacuna=False, ux=False, design_review=False, docs=False, testes=False, capacidade=3):
    if etapa == "consulta" or lacuna:
        passo = "Researcher: esclarecer lacuna" if lacuna else "Orchestrator: responder"
        return {"nivel": 0, "limite": 1, "etapas": [[passo]], "reclassificar": lacuna and etapa != "consulta"}

    # O sinal de maior risco prevalece. Ausência de informação não comprova baixo risco.
    if critico:
        nivel = 4
    elif integracao:
        nivel = 3
    elif local and not (comportamento or ux):
        nivel = 1
    else:
        nivel = 2
    limite = min(capacidade, 3 if nivel >= 3 else 2)
    etapas = []

    def incluir(*tarefas):
        for i in range(0, len(tarefas), limite):
            etapas.append(list(tarefas[i:i + limite]))

    if ux:
        incluir("Planner: viabilidade", "Product Designer: proposta")
    incluir("Orchestrator: plano curto" if nivel == 1 else "Planner: plano")
    if nivel == 4:
        incluir("Reviewer: arquitetura")
        incluir("Orchestrator: resolver bloqueios antes da aprovação")
    if etapa == "entrega":
        incluir("Aprovação humana do plano")
        trabalho = ["Developer: implementar e testar"]
        if nivel >= 3 and limite >= 2:
            trabalho.append("QA Engineer: preparar cenários")
            if docs and limite >= 3:
                trabalho.append("Technical Writer: preparar em leitura")
        incluir(*trabalho)
        if testes:
            incluir("QA Engineer: automatizar testes")
        incluir("Developer: conferir impacto documental")
        if docs:
            incluir("Technical Writer: documentar após liberação")
        incluir("Developer: integrar e fixar revisão" if docs else "Developer: justificar dispensa e fixar revisão")
        pareceres = ["QA Engineer: aceite", "Reviewer: diff e documentação"]
        if design_review:
            pareceres.append("Product Designer: Design Review")
        incluir(*pareceres)
        incluir("Orchestrator: conferir pareceres e CI na revisão final")
    return {"nivel": nivel, "limite": limite, "etapas": etapas, "reclassificar": False}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("etapa", choices=("consulta", "plano", "entrega"))
    cli.add_argument("--local", action="store_true", help="mudança local, reversível, com aceite e contrato estáveis")
    cli.add_argument("--comportamento", action="store_true", help="comportamento novo ou contrato alterado")
    cli.add_argument("--integracao", action="store_true", help="múltiplos serviços, dados persistentes ou compatibilidade")
    cli.add_argument("--critico", action="store_true", help="risco material ou efeito irreversível")
    cli.add_argument("--lacuna", action="store_true", help="investigação indispensável antes de escolher a rota")
    cli.add_argument("--ux", action="store_true", help="decisão de experiência em aberto")
    cli.add_argument("--design-review", action="store_true", help="parecer visual obrigatório na entrega")
    cli.add_argument("--docs", action="store_true", help="impacto no leitor ou dúvida sobre a dispensa")
    cli.add_argument("--testes", action="store_true", help="QA automatiza os testes que faltam antes do congelamento")
    cli.add_argument("--capacidade", type=int, choices=(1, 2, 3), default=3, help="máximo de especialistas disponíveis")
    print(json.dumps(rota(**vars(cli.parse_args())), ensure_ascii=False, separators=(",", ":")))
