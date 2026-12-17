# Equipe e perfis

[Legion](../README.md) · [Plugin](plugin.md) · **Equipe** · [Orquestração](orquestracao.md) · [Pacote portátil](instalacao.md) · [Publicação](publicacao.md)

Cada bot tem uma **Alma** (`SOUL.md`) que define seu papel e seus limites. As **skills** detalham os procedimentos de cada etapa. No Orca, você escolhe o provedor, o modelo e os acessos de cada bot.

Para consultar os itens de um bot existente, basta selecioná-lo em **Fluxo**. Configure os perfis abaixo se quiser coordenar tarefas entre bots.

## Comece com o Orchestrator

1. Crie o bot no Orca, conecte um provedor e teste uma conversa. Para delegar, reúna os bots no mesmo grupo.
2. No painel **Legion → Equipe**, vincule o papel Orchestrator ao bot. Siga as etapas para [preparar, revisar e aplicar os perfis](plugin.md#configurar-ou-atualizar-os-perfis). Se preferir trabalhar com o ZIP, use o [instalador portátil](instalacao.md#comece-com-o-orchestrator).
3. Reabra o Orca e envie o pedido abaixo ao Orchestrator em uma conversa nova.

> Faça um diagnóstico da equipe em modo de leitura. Compare os oito perfis com os recursos disponíveis. Oriente a configuração de provedores, modelos, esforços, skills, MCPs e conectores. Não altere nada nem envie mensagens.

Com os acessos validados, experimente a [primeira triagem](orquestracao.md#primeira-triagem).

## Perfis dos bots

Todos os perfis compartilham a skill [legion-communication](../skills/legion-communication/SKILL.md). A tabela apresenta as skills específicas de cada papel.

| Alma | Responsabilidade | Skills do papel |
| --- | --- | --- |
| [Orchestrator](../bots/orchestrator/SOUL.md) | Diagnostica acessos, coordena repasses e confere a entrega. | [legion-orchestrator](../skills/legion-orchestrator/SKILL.md), [handoff](../skills/handoff/SKILL.md) |
| [Researcher](../bots/researcher/SOUL.md) | Investiga o pedido e separa evidências de hipóteses em leitura. | [legion-researcher](../skills/legion-researcher/SKILL.md), [research](../skills/research/SKILL.md), [systematic-debugging](../skills/systematic-debugging/SKILL.md) |
| [Product Designer](../bots/product-designer/SOUL.md) | Propõe jornadas, estados e critérios visuais. Confere a implementação sob demanda. | [legion-product-designer](../skills/legion-product-designer/SKILL.md), [handoff](../skills/handoff/SKILL.md), [user-research](../skills/user-research/SKILL.md), [design-critique](../skills/design-critique/SKILL.md), [design-system-management](../skills/design-system-management/SKILL.md), [ux-writing](../skills/ux-writing/SKILL.md), [accessibility-review](../skills/accessibility-review/SKILL.md), [design-handoff](../skills/design-handoff/SKILL.md), [frontend-design](../skills/frontend-design/SKILL.md), [impeccable](../skills/impeccable/SKILL.md), [design-taste-frontend](../skills/design-taste-frontend/SKILL.md), [figma-design-context](../skills/figma-design-context/SKILL.md) |
| [Planner](../bots/planner/SOUL.md) | Define a especificação, o aceite e o plano para aprovação. | [legion-planner](../skills/legion-planner/SKILL.md), [grill-me](../skills/grill-me/SKILL.md), [grilling](../skills/grilling/SKILL.md), [to-spec](../skills/to-spec/SKILL.md), [writing-plans](../skills/writing-plans/SKILL.md), [diagram-design](../skills/diagram-design/SKILL.md), [design-handoff](../skills/design-handoff/SKILL.md) |
| [Developer](../bots/developer/SOUL.md) | Implementa, testa, integra a documentação e publica quando autorizado. | [legion-developer](../skills/legion-developer/SKILL.md), [implement](../skills/implement/SKILL.md), [tdd](../skills/tdd/SKILL.md), [developer-debugging](../skills/developer-debugging/SKILL.md), [verification-before-completion](../skills/verification-before-completion/SKILL.md), [frontend-design](../skills/frontend-design/SKILL.md), [impeccable](../skills/impeccable/SKILL.md), [figma-design-context](../skills/figma-design-context/SKILL.md) |
| [Technical Writer](../bots/technical-writer/SOUL.md) | Atualiza `docs/` em inglês ou justifica a dispensa. | [legion-technical-writer](../skills/legion-technical-writer/SKILL.md), [doc-coauthoring](../skills/doc-coauthoring/SKILL.md), [writing-for-agents](../skills/writing-for-agents/SKILL.md), [diagram-design](../skills/diagram-design/SKILL.md) |
| [QA Engineer](../bots/qa-engineer/SOUL.md) | Testa os critérios de aceite e registra evidências por revisão. | [legion-qa-engineer](../skills/legion-qa-engineer/SKILL.md), [qa-report](../skills/qa-report/SKILL.md), [webapp-testing](../skills/webapp-testing/SKILL.md), [systematic-debugging](../skills/systematic-debugging/SKILL.md), [verification-before-completion](../skills/verification-before-completion/SKILL.md), [detox-skill](../skills/detox-skill/SKILL.md) (opcional), [accessibility-review](../skills/accessibility-review/SKILL.md), [impeccable](../skills/impeccable/SKILL.md) |
| [Reviewer](../bots/reviewer/SOUL.md) | Revisa a mudança de forma independente e aponta bloqueios com arquivo e linha. | [legion-reviewer](../skills/legion-reviewer/SKILL.md), [code-review](../skills/code-review/SKILL.md), [differential-review](../skills/differential-review/SKILL.md), [software-design-principles](../skills/software-design-principles/SKILL.md), [verification-before-completion](../skills/verification-before-completion/SKILL.md) |

O pacote inclui procedimentos de UX/UI escritos para o Legion. A integração com as ferramentas oficiais do Figma depende do ambiente. Planner e Technical Writer recebem [Diagram Design](../skills/diagram-design/SKILL.md) com os recursos locais. O Planner representa o fluxo na conversa e o Technical Writer pode gerar a figura em `docs/` durante a etapa de documentação.

[Créditos e licenças das skills](../skills/NOTICE.md)

## Exemplo com três provedores

Você pode usar **um único provedor para os oito papéis** ou distribuir o trabalho entre os provedores disponíveis. Neste exemplo, Claude coordena e revisa, Codex projeta interfaces, planeja e implementa, e Antigravity cuida da pesquisa, da documentação e dos testes.

Consulte os [modelos e esforços de referência](instalacao.md#configuração-de-referência) e [confira as opções disponíveis](instalacao.md#2-escolha-o-provedor-e-cadastre-os-bots). O instalador preserva o provedor cadastrado em cada bot.

## MCPs e conectores

Comece com os arquivos locais e habilite apenas as integrações necessárias. O exemplo mantém a herança geral de MCPs desativada e o GitHub MCP em leitura. O instalador não cria conexões, transfere credenciais ou altera permissões no Orca.

| Papel | Consultas de referência | Recursos sob demanda |
| --- | --- | --- |
| [Orchestrator](instalacao.md#acessos-do-orchestrator) | GitHub | Sentry |
| [Researcher](instalacao.md#acessos-do-researcher) | GitHub, CodeGraph, Context7 | Sentry, relatórios agregados do GA4 |
| [Product Designer](instalacao.md#acessos-do-product-designer) | Design System e referências do projeto | GitHub, CodeGraph, Figma em leitura, Playwright, XcodeBuildMCP |
| [Planner](instalacao.md#acessos-do-planner) | GitHub, CodeGraph, Context7 | Sentry, documentação da OpenAI |
| [Developer](instalacao.md#acessos-do-developer) | GitHub, CodeGraph, Context7 | Playwright, XcodeBuildMCP, Sentry, documentação da OpenAI |
| [Technical Writer](instalacao.md#acessos-do-technical-writer) | GitHub, CodeGraph, Context7 | Documentação da OpenAI |
| [QA Engineer](instalacao.md#acessos-do-qa-engineer) | GitHub, CodeGraph, Context7 | Playwright, XcodeBuildMCP, Sentry |
| [Reviewer](instalacao.md#acessos-do-reviewer) | GitHub, CodeGraph, Context7 | Sentry, documentação da OpenAI |

Se você usa outro provedor Git, confirme o remote e valide separadamente o acesso a PRs e pipelines. Confira os MCPs com `orca bot tools --bot "Orchestrator" --json`, trocando o nome para cada perfil. No chat do próprio bot, use `orca bot connectors --json` e teste uma consulta autorizada por serviço.

## Como adaptar o grupo

| Arquivo | O que você pode ajustar |
| --- | --- |
| [config.json](../config.json) | Nome do grupo, responsável, workspace, repositórios e configuração de referência por papel. |
| [bots/](../bots/) | Alma de cada bot. O instalador substitui campos como `{{workspace}}` na geração. |
| [skills/](../skills/) | Procedimentos compartilhados ou específicos de cada papel. |
| [Referencia.html](../Referencia.html) | Prévia offline. As edições no formulário duram até fechar a aba e não alteram o JSON. |
| [instalar.py](../instalar.py) | Geração, simulação, aplicação e comparação dos arquivos locais. |

Se mudar os papéis ou as integrações, gere os perfis novamente e confira a tabela do Orchestrator antes de reaplicar. Os [exemplos de configuração](instalacao.md#4-configure-as-integrações-no-orca) mostram como testar cada acesso.

## Comunicação no grupo

O instalador inclui a regra `config.comunicacao` de [config.json](../config.json) em cada Alma. Por padrão, os bots começam pela decisão, pelo resultado ou pela próxima ação. Ao retomar uma tarefa, o Orchestrator indica onde parou e o que falta.

Nos oito perfis, a Alma orienta respostas breves e pede que o bot carregue [legion-communication](../skills/legion-communication/SKILL.md) uma vez por contexto, antes de perguntas, respostas técnicas, planos, specs ou pareceres. Não é preciso citar a skill no pedido.

Em trabalho coordenado, o Orchestrator atualiza o histórico no item da demanda e resume no chat os marcos que mudam o estado, a decisão ou o próximo passo. Especialistas devolvem pareceres e repasses breves, com revisão e evidências acessíveis. O plano ou a spec pode ficar no painel, com link no chat. Perguntas pontuais usam o controle do provedor quando disponível. A aprovação da execução identifica a ação, o escopo e a revisão. Veja [como atualizar e validar a comunicação](instalacao.md#comunicação-no-chat).

## Engenharia de prompts

As Almas orientam o que cada bot precisa ler, quando agir e quais evidências repassar. O objetivo é reduzir o consumo de tokens sem perder as regras de aprovação e validação.

| Técnica | Como os bots usam |
| --- | --- |
| **Prompt compression** | A Alma resume as decisões e os limites do papel. Os procedimentos detalhados ficam nas skills, evitando repetir instruções em toda conversa. |
| **Progressive disclosure** | Cada bot carrega apenas as skills necessárias à etapa, uma vez por contexto. O QA, por exemplo, só consulta a matriz de resultados na validação final. |
| **Conditional prompting** | O risco define o fluxo. O Orchestrator pode propor um plano curto para um ajuste isolado e reversível. Uma mudança crítica exige revisão de arquitetura antes da aprovação. |
| **Role prompting** | Cada especialista sabe o que pode alterar e quando deve devolver a tarefa. O Technical Writer só edita `docs/` após o Developer liberar a escrita. |
| **Context engineering** | O Planner reaproveita evidências válidas da mesma revisão e investiga apenas as lacunas que podem mudar a decisão. |
| **Output constraints** | Cada entrega destaca o que o próximo responsável precisa decidir. O Reviewer informa o parecer, a revisão analisada, os achados com arquivo e linha e as lacunas. |
| **Stop conditions** | O bot encerra o trabalho na etapa solicitada. Se o pedido for apenas de triagem, o Planner devolve as evidências e para antes de elaborar o plano. |
| **Delta handoff** | Após uma correção, o repasse preserva os campos obrigatórios e destaca o que mudou, a nova revisão e as evidências relevantes, sem copiar todo o histórico. |
