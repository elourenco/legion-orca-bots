![Legion Orca Bots](docs/assets/banner.svg)

# Legion Orca Bots

[![CI do pacote na main](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml/badge.svg?branch=main&event=push)](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml)
[![Última release](https://img.shields.io/github/v/release/elourenco/legion-orca-bots?label=release&color=08685c)](https://github.com/elourenco/legion-orca-bots/releases/latest)

O Legion reúne oito bots no Orca para investigar uma demanda, desenhar a experiência quando necessário, planejar a solução, implementar, documentar, testar e revisar. Você escolhe onde parar. O **Orchestrator** coordena o grupo e pede sua aprovação antes de iniciar a implementação.

Cada bot tem uma **Alma** (`SOUL.md`) que define o papel e os limites de atuação. As **skills** descrevem como executar cada tarefa. Você escolhe quais **servidores MCP e conectores** disponibilizar a cada bot no Orca.

[Como começar](#como-começar) · [Três provedores](#exemplo-com-três-provedores) · [Almas e skills](#perfis-dos-bots) · [MCPs e conectores](#mcps-e-conectores) · [Auditoria](#auditoria-da-configuração-de-referência)

## Exemplo com três provedores

Você pode usar **um único provedor para os oito papéis** ou distribuir o trabalho entre os provedores disponíveis. Neste exemplo, Claude coordena e revisa, Codex projeta interfaces, planeja e implementa, e Antigravity cuida da pesquisa, da documentação e dos testes.

| Papel | Provedor | Modelo | Esforço |
| --- | --- | --- | --- |
| Orchestrator | 🟠 Claude | Sonnet 5.5 | Medium |
| Researcher | 🔵 Antigravity | Gemini 4 Neon | Medium |
| Product Designer (sob demanda) | 🟢 Codex | GPT-6.2 Sol | Medium |
| Planner | 🟢 Codex | GPT-6.3 Astra | High |
| Developer | 🟢 Codex | GPT-6.2 Sol | Medium |
| Technical Writer | 🔵 Antigravity | Gemini 4 Neon | Low |
| QA Engineer | 🔵 Antigravity | Gemini 4 Neon | Medium |
| Reviewer | 🟠 Claude | Opus 5.5 | High |

Confira os [modelos e esforços disponíveis no seu Orca](docs/instalacao.md#2-escolha-o-provedor-e-cadastre-os-bots). O instalador preserva o provedor cadastrado em cada bot. O Orchestrator usa [config.json](config.json) como referência para o diagnóstico.

## Como começar

Baixe o ZIP de instalação na [release mais recente](https://github.com/elourenco/legion-orca-bots/releases/latest) e extraia a pasta inteira. Para testar uma branch antes da publicação, use **Code → Download ZIP** nessa branch. Abra [Referencia.html](Referencia.html) no navegador para conhecer as Almas, skills e integrações offline.

Para inspecionar os oito perfis sem instalar o Orca, execute na pasta extraída com Python 3.9 ou superior. Escolha uma pasta de saída que ainda não exista.

```sh
python3 instalar.py --gerar meus-perfis
```

### Comece com o Orchestrator

1. Crie o grupo no Orca e cadastre um bot chamado `Orchestrator`. Escolha um provedor conectado e teste uma conversa.
2. Em uma cópia local de [config.json](config.json), substitua os valores de exemplo do bloco `config`. Mantenha credenciais e configurações privadas fora do repositório.
3. Feche o Orca. Simule a instalação com o primeiro comando e confira os arquivos que serão substituídos. Se o bot já tiver instruções próprias, incorpore as personalizações antes de aplicar.

```sh
python3 instalar.py --bot Orchestrator
python3 instalar.py --bot Orchestrator --aplicar
python3 instalar.py --bot Orchestrator --verificar
```

Reabra o Orca e envie esta mensagem ao Orchestrator em uma conversa nova.

> Faça um diagnóstico da equipe em modo de leitura. Compare os oito perfis com os recursos disponíveis. Oriente a configuração de provedores, modelos, esforços, skills, MCPs e conectores. Não altere nada nem envie mensagens.

Cadastre os outros bots no mesmo grupo com os nomes da tabela. Se ainda não precisar do Product Designer, o instalador mantém o fluxo dos sete papéis originais. Para instalar a equipe inteira, repita os três comandos sem `--bot Orchestrator`. O instalador copia as Almas e skills, cria um backup antes de substituir arquivos e informa as diferenças. Consulte o [guia de instalação e recuperação](docs/instalacao.md).

## Fluxo de trabalho

![O Researcher investiga e o Planner consolida o plano com o Product Designer quando necessário. Após sua aprovação, o Developer implementa, o Technical Writer documenta e o Developer integra. QA Engineer, Reviewer e, quando solicitado, Product Designer avaliam a mesma revisão em paralelo. O Orchestrator reúne os resultados.](docs/assets/fluxo.svg)

[Abrir o diagrama em tamanho original](docs/assets/fluxo.svg) · [Consultar a fonte HTML](docs/fluxo.html)

- O Orchestrator chama o **Product Designer** quando há uma decisão de experiência, como desenhar a recuperação de um envio interrompido. O Designer propõe os estados visíveis e o Planner verifica se a API permite retomar a operação. Eles podem trabalhar em paralelo nas questões independentes.
- Para uma correção visual já especificada ou uma API sem impacto na experiência, o fluxo segue direto para o Planner. Um pedido só de análise ou design termina com a proposta.
- **Você aprova o plano** antes da implementação. Se o escopo mudar, o Orchestrator devolve a decisão ao Planner.
- **Só um bot escreve por vez na worktree.** O Developer libera a escrita para o Technical Writer e depois integra a documentação à revisão.
- **QA e revisão usam o mesmo SHA ou patch imutável.** Para concluir a entrega completa, o Orchestrator exige documentação integrada ou dispensa justificada, `QA APROVADO`, `SEM BLOQUEIOS` e os checks obrigatórios aprovados na revisão final. Quando solicitado ou previsto no aceite, o Design Review também exige `DESIGN CONFORME` na mesma revisão e na versão aprovada do design. Se algo mudar, a equipe reavalia o impacto e atualiza os pareceres.

Publicar a branch ou abrir um PR em rascunho exige autorização. Merge, deploy, alterações em issues e reviews formais também dependem de um pedido explícito.

## Perfis dos bots

O instalador inclui a regra de `config.comunicacao` de [config.json](config.json) na Alma de cada bot. Para pessoas, os bots começam pela decisão, pelo resultado ou pela próxima ação. Nos repasses, mantêm os campos obrigatórios e enviam só o que o próximo bot precisa. O Orchestrator também indica onde a tarefa parou e o que falta.

| Alma | Responsabilidade | Skills do papel |
| --- | --- | --- |
| [Orchestrator](bots/orchestrator/SOUL.md) | Diagnostica acessos, coordena repasses e confere a entrega. | [legion-orchestrator](skills/legion-orchestrator/SKILL.md), [handoff](skills/handoff/SKILL.md) |
| [Researcher](bots/researcher/SOUL.md) | Investiga o pedido e separa evidências de hipóteses em leitura. | [legion-researcher](skills/legion-researcher/SKILL.md), [research](skills/research/SKILL.md), [systematic-debugging](skills/systematic-debugging/SKILL.md) |
| [Product Designer](bots/product-designer/SOUL.md) | Propõe jornadas, estados e critérios visuais. Confere a implementação sob demanda. | [legion-product-designer](skills/legion-product-designer/SKILL.md), [handoff](skills/handoff/SKILL.md), [user-research](skills/user-research/SKILL.md), [design-critique](skills/design-critique/SKILL.md), [design-system-management](skills/design-system-management/SKILL.md), [ux-writing](skills/ux-writing/SKILL.md), [accessibility-review](skills/accessibility-review/SKILL.md), [design-handoff](skills/design-handoff/SKILL.md), [frontend-design](skills/frontend-design/SKILL.md), [impeccable](skills/impeccable/SKILL.md), [design-taste-frontend](skills/design-taste-frontend/SKILL.md), [figma-design-context](skills/figma-design-context/SKILL.md) |
| [Planner](bots/planner/SOUL.md) | Define a especificação, o aceite e o plano para aprovação. | [legion-planner](skills/legion-planner/SKILL.md), [grill-me](skills/grill-me/SKILL.md), [grilling](skills/grilling/SKILL.md), [to-spec](skills/to-spec/SKILL.md), [writing-plans](skills/writing-plans/SKILL.md), [diagram-design](skills/diagram-design/SKILL.md), [design-handoff](skills/design-handoff/SKILL.md) |
| [Developer](bots/developer/SOUL.md) | Implementa, testa, integra a documentação e publica quando autorizado. | [legion-developer](skills/legion-developer/SKILL.md), [implement](skills/implement/SKILL.md), [tdd](skills/tdd/SKILL.md), [developer-debugging](skills/developer-debugging/SKILL.md), [verification-before-completion](skills/verification-before-completion/SKILL.md), [frontend-design](skills/frontend-design/SKILL.md), [impeccable](skills/impeccable/SKILL.md), [figma-design-context](skills/figma-design-context/SKILL.md) |
| [Technical Writer](bots/technical-writer/SOUL.md) | Atualiza `docs/` em inglês ou justifica a dispensa. | [legion-technical-writer](skills/legion-technical-writer/SKILL.md), [doc-coauthoring](skills/doc-coauthoring/SKILL.md), [writing-for-agents](skills/writing-for-agents/SKILL.md), [diagram-design](skills/diagram-design/SKILL.md) |
| [QA Engineer](bots/qa-engineer/SOUL.md) | Testa os critérios de aceite e registra evidências por revisão. | [legion-qa-engineer](skills/legion-qa-engineer/SKILL.md), [qa-report](skills/qa-report/SKILL.md), [webapp-testing](skills/webapp-testing/SKILL.md), [systematic-debugging](skills/systematic-debugging/SKILL.md), [verification-before-completion](skills/verification-before-completion/SKILL.md), [detox-skill](skills/detox-skill/SKILL.md) (opcional), [accessibility-review](skills/accessibility-review/SKILL.md), [impeccable](skills/impeccable/SKILL.md) |
| [Reviewer](bots/reviewer/SOUL.md) | Revisa a mudança de forma independente e aponta bloqueios com arquivo e linha. | [legion-reviewer](skills/legion-reviewer/SKILL.md), [code-review](skills/code-review/SKILL.md), [differential-review](skills/differential-review/SKILL.md), [software-design-principles](skills/software-design-principles/SKILL.md), [verification-before-completion](skills/verification-before-completion/SKILL.md) |

O pacote inclui procedimentos de UX/UI escritos para o Legion. A integração com as ferramentas oficiais do Figma depende do ambiente. Planner e Technical Writer recebem [Diagram Design](skills/diagram-design/SKILL.md) com os recursos locais. O Planner representa o fluxo na conversa e o Technical Writer pode gerar a figura em `docs/` durante a etapa de documentação.

[Créditos e licenças das skills](skills/NOTICE.md)

## MCPs e conectores

Comece com os arquivos locais e habilite apenas as integrações necessárias. O exemplo mantém a herança geral de MCPs desativada e o GitHub MCP em leitura. O instalador não cria conexões, transfere credenciais ou altera permissões no Orca.

| Papel | Consultas de referência | Recursos sob demanda |
| --- | --- | --- |
| [Orchestrator](docs/instalacao.md#acessos-do-orchestrator) | GitHub | Sentry |
| [Researcher](docs/instalacao.md#acessos-do-researcher) | GitHub, CodeGraph, Context7 | Sentry, relatórios agregados do GA4 |
| [Product Designer](docs/instalacao.md#acessos-do-product-designer) | Design System e referências do projeto | GitHub, CodeGraph, Figma em leitura, Playwright, XcodeBuildMCP |
| [Planner](docs/instalacao.md#acessos-do-planner) | GitHub, CodeGraph, Context7 | Sentry, documentação da OpenAI |
| [Developer](docs/instalacao.md#acessos-do-developer) | GitHub, CodeGraph, Context7 | Playwright, XcodeBuildMCP, Sentry, documentação da OpenAI |
| [Technical Writer](docs/instalacao.md#acessos-do-technical-writer) | GitHub, CodeGraph, Context7 | Documentação da OpenAI |
| [QA Engineer](docs/instalacao.md#acessos-do-qa-engineer) | GitHub, CodeGraph, Context7 | Playwright, XcodeBuildMCP, Sentry |
| [Reviewer](docs/instalacao.md#acessos-do-reviewer) | GitHub, CodeGraph, Context7 | Sentry, documentação da OpenAI |

Se você usa outro provedor Git, confirme o remote e valide separadamente o acesso a PRs e pipelines. Confira os MCPs com `orca bot tools --bot "Orchestrator" --json`, trocando o nome para cada perfil. No chat do próprio bot, use `orca bot connectors --json` e teste uma consulta autorizada por serviço.

## Auditoria da configuração de referência

A validação local desta configuração cobriu três grupos com oito bots cada. Os 24 perfis passaram em `--verificar` e a reaplicação não gerou mudanças. Nas seis instalações do Diagram Design, os verificadores de estrutura e geometria passaram com [o diagrama do fluxo](docs/fluxo.html).

O teste do ZIP gera os oito perfis, compara a referência offline com os prompts do pacote e simula a instalação em registros temporários. Também testa a atualização de uma equipe sem Product Designer, a reaplicação sem mudanças e a restauração de recursos do Diagram Design sem substituir as Almas.

Para conferir sua instalação, execute `python3 instalar.py --verificar` e peça o diagnóstico ao Orchestrator. A verificação compara arquivos. Login, permissões, cota e execução de uma tarefa completa precisam ser validados no seu ambiente.

## Primeira triagem

No grupo do Orca, envie o pedido ao Orchestrator. Substitua `org/repo#123` pela referência de uma issue conhecida.

> Investigue org/repo#123 com o Researcher. Aguarde a resposta final e me diga qual repositório está envolvido, quais fontes vocês consultaram e o que falta confirmar. Pare antes do planejamento.

Se faltar uma resposta, confira se o bot recebeu a mensagem antes de reenviar. O recibo confirma o registro da mensagem. A etapa termina quando o bot responde com o resultado ou informa o bloqueio.

## Como adaptar o grupo

| Arquivo | O que você pode ajustar |
| --- | --- |
| [config.json](config.json) | Nome do grupo, responsável, workspace, repositórios e configuração de referência por papel. |
| [bots/](bots/) | Alma de cada bot. O instalador substitui campos como `{{workspace}}` na geração. |
| [skills/](skills/) | Procedimentos compartilhados ou específicos de cada papel. |
| [Referencia.html](Referencia.html) | Prévia offline. As edições no formulário duram até fechar a aba e não alteram o JSON. |
| [instalar.py](instalar.py) | Geração, simulação, aplicação e comparação dos arquivos locais. |

Se mudar os papéis ou as integrações, gere os perfis novamente e confira a tabela do Orchestrator antes de reaplicar. Os [exemplos de configuração](docs/instalacao.md#4-configure-as-integrações-no-orca) mostram como testar cada acesso.

## Publicação de versões

O [GitHub Actions](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml) testa o ZIP nos PRs para a `main` e nos pushes para essa branch. Só o merge de um PR na `main` inicia a publicação. Cada merge incrementa o patch da maior tag estável `vX.Y.Z` e usa o commit integrado para montar o pacote.

Após validar o pacote na `main`, o workflow confirma na API do GitHub que o SHA do push corresponde ao merge de um PR para essa branch. Um push direto encerra o fluxo após a validação.

O job de publicação roda em fila. Ele testa a instalação em uma pasta temporária, cria a tag e envia o ZIP e o SHA-256 para um rascunho. Se o envio falhar, reexecute o job **Publicar versão** no mesmo evento. Ele reutiliza a tag e o rascunho da revisão e preserva releases já publicadas.

Os scripts de publicação ficam no repositório Git. Para testá-los, execute os comandos abaixo na raiz do clone. O primeiro gera o pacote do último commit em `dist/`. O segundo simula a publicação sem acessar o GitHub. O último verifica os filtros de leitura do Sentry, CodeGraph e GA4 com servidores simulados.

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar-release.sh
node --test scripts/sentry-leitura.test.mjs
```
