![Legion Orca Bots](docs/assets/banner.svg)

# Legion Orca Bots

[![CI do pacote na main](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml/badge.svg?branch=main&event=push)](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml)
[![Última release](https://img.shields.io/github/v/release/elourenco/legion-orca-bots?label=release&color=08685c)](https://github.com/elourenco/legion-orca-bots/releases/latest)

Sete perfis para trabalhar no Orca a partir de um ticket, uma ideia ou um pull request. O **Orchestrator** coordena os bots até a etapa que você pediu. Dá para parar na triagem, pedir um plano ou acompanhar a implementação até os testes e a revisão.

O pacote inclui os prompts, cinco skills e um instalador local em Python. O Orca executa os bots. O instalador copia os arquivos dos perfis para bots já cadastrados.

[Instalação e acessos](docs/instalacao.md) · [Perfis dos bots](#perfis-dos-bots) · [Fluxo de trabalho](#fluxo-de-trabalho) · [Primeira triagem](#primeira-triagem)

## Como começar

Baixe o ZIP de instalação na [release mais recente](https://github.com/elourenco/legion-orca-bots/releases/latest) e extraia a pasta inteira. Abra [Referencia.html](Referencia.html) no navegador para conhecer os perfis. A página funciona offline e permite personalizar e baixar cada prompt. As mudanças ficam na aba aberta.

### Comece com o Orchestrator

1. No Orca, crie um bot chamado `Orchestrator` com um provedor conectado. Pode usar o modelo e o esforço padrão. Teste uma conversa antes de continuar.
2. Personalize [config.json](config.json), feche o Orca e execute os comandos na pasta extraída com Python 3.9 ou superior. Se o bot já tinha instruções próprias, preserve suas personalizações antes de aplicar.

```sh
python3 instalar.py --bot Orchestrator
python3 instalar.py --bot Orchestrator --aplicar
python3 instalar.py --bot Orchestrator --verificar
```

Reabra o Orca e envie esta mensagem ao Orchestrator em uma conversa nova.

> Faça um diagnóstico da equipe em modo de leitura. Compare os sete perfis com os recursos disponíveis. Oriente a configuração de provedores, modelos, esforços, skills, MCPs e conectores. Não altere nada nem envie mensagens.

O Orchestrator indica o que conseguiu confirmar e como corrigir cada pendência. Você pode [instalar um bot por vez ou a equipe completa](docs/instalacao.md). As escolhas de Copilot e Grok são exemplos. Para explorar os sete perfis sem instalar, rode `python3 instalar.py --gerar meus-perfis` com uma pasta de saída nova.

## Fluxo de trabalho

![O Researcher investiga e o Planner propõe o plano. Após sua aprovação, o Developer implementa, o Technical Writer documenta e o Developer integra. QA Engineer e Reviewer avaliam a mesma revisão em paralelo. O Orchestrator reúne os resultados.](docs/assets/fluxo.svg)

[Abrir o diagrama em tamanho original](docs/assets/fluxo.svg) · [Consultar a fonte HTML](docs/fluxo.html)

- **Você aprova o plano** antes da implementação. Se o escopo mudar, o Orchestrator devolve a decisão ao Planner.
- **Só um bot escreve por vez na worktree.** O Developer libera a escrita para o Technical Writer e depois integra a documentação à revisão.
- **QA e revisão usam o mesmo SHA ou diff.** Se houver uma correção, o responsável repete as verificações afetadas e registra a nova revisão. O Orchestrator confere os dois pareceres antes de concluir.

Publicar a branch ou abrir um PR em rascunho exige autorização. Merge, deploy, transições no Jira e reviews formais também dependem de um pedido explícito.

## Perfis dos bots

| Perfil | O que entrega |
| --- | --- |
| [Orchestrator](bots/orchestrator/SOUL.md) | Diagnostica o ambiente, orienta a configuração dos bots e coordena os repasses até a entrega. |
| [Researcher](bots/researcher/SOUL.md) | Identifica o repositório, as dependências e as evidências do ticket em modo de leitura. |
| [Planner](bots/planner/SOUL.md) | Propõe a especificação, os critérios de aceite e o plano de execução. |
| [Developer](bots/developer/SOUL.md) | Implementa e testa o plano aprovado. Quando autorizado, mantém o PR e anexa as evidências. |
| [Technical Writer](bots/technical-writer/SOUL.md) | Atualiza `docs/` em inglês ou explica por que a mudança dispensa documentação. |
| [QA Engineer](bots/qa-engineer/SOUL.md) | Verifica cada critério de aceite e identifica lacunas na automação. |
| [Reviewer](bots/reviewer/SOUL.md) | Revisa o diff contra a especificação e aponta riscos e bloqueios com arquivo e linha. |

## Primeira triagem

No grupo do Orca, envie o pedido ao Orchestrator. Troque `PROJ-123` por um ticket conhecido.

> Investigue PROJ-123 com o Researcher. Aguarde a resposta final e me diga qual repositório está envolvido, quais fontes vocês consultaram e o que falta confirmar. Pare antes do planejamento.

Se faltar uma resposta, confira se o bot recebeu a mensagem antes de reenviar. O recibo confirma a entrega da pergunta. A etapa termina quando o bot responde com o resultado ou informa o bloqueio.

## Como adaptar o projeto

| Arquivo | Quando alterar |
| --- | --- |
| [config.json](config.json) | Para definir o workspace, os repositórios, o grupo e as skills de cada perfil. |
| [bots/](bots/) | Para ajustar as instruções de cada bot em `SOUL.md`. O instalador substitui campos como `{{workspace}}`. |
| [skills/](skills/) | Para editar as skills distribuídas com os perfis. |
| [instalar.py](instalar.py) | Para consultar como o instalador localiza, copia e compara os arquivos. |
| [Referencia.html](Referencia.html) | Para atualizar a cópia offline dos perfis. Os dados da página são independentes do instalador. |

Todos os perfis usam [humanizer](skills/humanizer/SKILL.md). O Orchestrator também usa [i-have-adhd](skills/i-have-adhd/SKILL.md), o Planner combina [grill-me](skills/grill-me/SKILL.md) com [grilling](skills/grilling/SKILL.md) e o Reviewer usa [code-review](skills/code-review/SKILL.md). Consulte os [créditos e as licenças das skills](skills/NOTICE.md).

## Publicação de versões

O [GitHub Actions](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml) testa o ZIP nos PRs para a `main` e nos pushes para essa branch. Só o merge de um PR na `main` inicia a publicação. Cada merge incrementa o patch da maior tag estável `vX.Y.Z` e usa o commit integrado para montar o pacote.

Após validar o pacote na `main`, o workflow confirma na API do GitHub que o SHA do push corresponde ao merge de um PR para essa branch. Um push direto encerra o fluxo após a validação.

O job de publicação roda em fila. Ele testa a instalação em uma pasta temporária, cria a tag e envia o ZIP e o SHA-256 para um rascunho. Se o envio falhar, reexecute o job **Publicar versão** no mesmo evento. Ele reutiliza a tag e o rascunho da revisão e preserva releases já publicadas.

Os scripts de publicação ficam no repositório Git. Para testá-los, execute os comandos abaixo na raiz do clone. O primeiro gera o pacote do último commit em `dist/`. O segundo simula a publicação sem acessar o GitHub.

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar-release.sh
```
