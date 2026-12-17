![Legion Orca Bots](docs/assets/banner.svg)

# Legion Orca Bots

[![CI do pacote na main](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml/badge.svg?branch=main&event=push)](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml)
[![Última release](https://img.shields.io/github/v/release/elourenco/legion-orca-bots?label=release&color=08685c)](https://github.com/elourenco/legion-orca-bots/releases/latest)

O Legion reúne oito bots no Orca para investigar uma demanda, desenhar a experiência quando necessário, planejar a solução, implementar, documentar, testar e revisar. Você escolhe onde parar. O **Orchestrator** coordena o grupo e pede sua aprovação antes de iniciar a implementação.

Cada bot tem uma **Alma** (`SOUL.md`) que define o papel e os limites de atuação. As **skills** descrevem como executar cada tarefa. Você escolhe quais **servidores MCP e conectores** disponibilizar a cada bot no Orca.

[Como começar](#como-começar) · [Três provedores](#exemplo-com-três-provedores) · [Engenharia de prompts](#engenharia-de-prompts) · [Almas e skills](#perfis-dos-bots) · [MCPs e conectores](#mcps-e-conectores) · [Auditoria](#auditoria-da-configuração-de-referência)

## Plugin do Orca

No Orca Desktop 1.4.312 ou posterior, abra **Configurações → Plugins → Adicionar plugin**. Use a pasta extraída do ZIP ou, após a primeira versão com o manifesto, a URL Git `https://github.com/elourenco/legion-orca-bots.git`. Confira o acesso do worker e abra **Legion** na lateral direita de um workspace de projeto.

- **Fluxo** mostra o que precisa de você, o responsável, o tempo por estado e os pareceres de cada revisão. Selecione um bot local para começar.
- **Equipe** prepara um instalador personalizado para um ou mais papéis. Atualizar o plugin mantém as suas Almas e skills intactas até você revisar e aplicar a proposta.

[Instalação, acesso e recuperação](docs/plugin.md) · [Publicar no catálogo comunitário](docs/plugin.md#publicar-no-catálogo-comunitário) · [Usar o pacote portátil](#como-começar)

![Legion em temas claro e escuro com dados fictícios](plugin/capa.png)

## Exemplo com três provedores

Você pode usar **um único provedor para os oito papéis** ou distribuir o trabalho entre os provedores disponíveis. Neste exemplo, Claude coordena e revisa, Codex projeta interfaces, planeja e implementa, e Antigravity cuida da pesquisa, da documentação e dos testes.

| Papel | Provedor | Modelo | Esforço |
| --- | --- | --- | --- |
| Orchestrator | 🟠 Claude | Opus 5.5 | Medium |
| Researcher | 🔵 Antigravity | Gemini 4 Neon | Medium |
| Product Designer (sob demanda) | 🟢 Codex | GPT-6.2 Sol | Medium |
| Planner | 🟢 Codex | GPT-6.3 Astra | High |
| Developer | 🟢 Codex | GPT-6.2 Sol | Medium |
| Technical Writer | 🔵 Antigravity | Gemini 4 Neon | Medium |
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

![As cinco rotas do Orchestrator, da consulta direta à mudança crítica com revisão de arquitetura. Toda implementação exige aprovação e a entrega completa exige QA e revisão independente.](docs/assets/fluxo.svg)

[Abrir o diagrama](docs/assets/fluxo.svg) · [Consultar a versão HTML](docs/fluxo.html)

O **Orchestrator** escolhe a rota pelo impacto confirmado no código. Você pode pedir uma análise, um plano ou uma entrega sem escolher o nível. Uma alteração de uma linha que comprometa a autorização continua sendo crítica.

| Nível | Quando usar | Quem começa |
| --- | --- | --- |
| 0 · Consulta | Status ou investigação pontual | Orchestrator responde ou pede ao Researcher a evidência que falta e para. |
| 1 · Simples | Ajuste local reversível, contrato estável e aceite claro | Orchestrator propõe escopo, aceite e teste. |
| 2 · Média | Mudança de comportamento ou de contrato bem delimitada | Planner prepara o plano. Se houver decisão de UX, Product Designer pode propor a experiência em paralelo. |
| 3 · Complexa | Migração, sincronização, compatibilidade ou vários repositórios | Planner fixa contratos, dependências e recuperação. |
| 4 · Crítica | Risco material de perda, falha de autorização ou efeito irreversível | Reviewer examina a arquitetura proposta pelo Planner antes da aprovação humana. |

**Você aprova o plano antes da implementação.** Nos níveis 3 e 4, enquanto o Developer implementa, QA pode preparar cenários e o Technical Writer pode mapear documentos em leitura. O limite é de dois especialistas simultâneos nos níveis 1 e 2 e três nos níveis 3 e 4, reduzido conforme a disponibilidade de recursos. Há um escritor por worktree.

Se o diff não afetar o leitor, o Developer justifica a dispensa de documentação e o Reviewer confere. Havendo impacto, dúvida ou exigência, o Developer libera a escrita para o Writer e depois integra a documentação. QA e Reviewer avaliam o mesmo SHA ou patch imutável em paralelo quando possível. O Orchestrator exige documentação integrada ou dispensa justificada, `QA APROVADO`, `SEM BLOQUEIOS`, checks obrigatórios aprovados e `DESIGN CONFORME` quando solicitado ou previsto no aceite.

Uma correção pontual exige novos pareceres sobre a revisão final e reteste do impacto. Mudanças de escopo voltam ao Planner e exigem nova aprovação. [Como simular as rotas e medir consumo](docs/instalacao.md#simular-o-fluxo-adaptativo).

Publicar a branch ou abrir um PR em rascunho exige autorização. Merge, deploy, alterações em issues e reviews formais também dependem de um pedido explícito.

### Painel de progresso

Em uma entrega complexa ou crítica, peça “mostre o progresso por frente e revisão”. O Orchestrator usa os marcos do item para apresentar a situação mais recente, o que depende de você e o histórico navegável. Selecione um marco para comparar os pareceres daquela revisão. Cada painel indica a data do último marco. Uma nova consulta reflete as mudanças seguintes.

O painel funciona no chat com visualizações habilitadas e Python 3.9+. Sem esse suporte ou para itens antigos sem marcos, o Lead responde em texto. Veja [formato, exemplo e validação](skills/legion-orchestrator/painel.md).

## Engenharia de prompts

As Almas orientam o que cada bot precisa ler, quando agir e quais evidências repassar. O objetivo é reduzir o consumo de tokens sem perder as regras de aprovação e validação.

| Técnica | Melhoria |
| --- | --- |
| **Prompt compression** | A Alma resume as decisões e os limites do papel. Os procedimentos detalhados ficam nas skills, evitando repetir instruções em toda conversa. |
| **Progressive disclosure** | Cada bot carrega apenas as skills necessárias à etapa, uma vez por contexto. O QA, por exemplo, só consulta a matriz de resultados na validação final. |
| **Conditional prompting** | O risco define o fluxo. O Orchestrator pode propor um plano curto para um ajuste isolado e reversível. Uma mudança crítica exige revisão de arquitetura antes da aprovação. |
| **Role prompting** | Cada especialista sabe o que pode alterar e quando deve devolver a tarefa. O Technical Writer só edita `docs/` após o Developer liberar a escrita. |
| **Context engineering** | O Planner reaproveita evidências válidas da mesma revisão e investiga apenas as lacunas que podem mudar a decisão. |
| **Output constraints** | Cada entrega destaca o que o próximo responsável precisa decidir. O Reviewer informa o parecer, a revisão analisada, os achados com arquivo e linha e as lacunas. |
| **Stop conditions** | O bot encerra o trabalho na etapa solicitada. Se o pedido for apenas de triagem, o Planner devolve as evidências e para antes de elaborar o plano. |
| **Delta handoff** | Após uma correção, o repasse preserva os campos obrigatórios e destaca o que mudou, a nova revisão e as evidências relevantes, sem copiar todo o histórico. |

## Perfis dos bots

O instalador inclui a regra `config.comunicacao` de [config.json](config.json) em cada Alma. Por padrão, os bots começam pela decisão, pelo resultado ou pela próxima ação. Ao retomar uma tarefa, o Orchestrator indica onde parou e o que falta.

Nos oito perfis, a Alma orienta respostas breves e pede que o bot carregue [legion-communication](skills/legion-communication/SKILL.md) uma vez por contexto, antes de perguntas, respostas técnicas, planos, specs ou pareceres. Não é preciso citar a skill no pedido.

Em trabalho coordenado, o Orchestrator atualiza o histórico no item da demanda e resume no chat os marcos que mudam o estado, a decisão ou o próximo passo. Especialistas devolvem pareceres e repasses breves, com revisão e evidências acessíveis. O plano ou a spec pode ficar no painel, com link no chat. Perguntas pontuais usam o controle do provedor quando disponível. A aprovação da execução identifica a ação, o escopo e a revisão. Veja [como atualizar e validar a comunicação](docs/instalacao.md#comunicação-no-chat).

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

O teste de instalação executa o roteador extraído do ZIP para conferir os cinco níveis, a ordem de aprovação, a revisão de arquitetura, os limites de paralelismo e a separação entre preparação e aceite.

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

Antes de finalizar cada PR, atualize a referência da base e prepare o próximo patch no [manifesto](orca-plugin.json). Inclua o arquivo no PR. Se outro PR entrar antes, atualize a base e repita a preparação.

```sh
git fetch origin main --tags
bash scripts/versao.sh --preparar origin/main
orca plugin validate . --json
orca plugin inspect . --json
```

### Notas de versão

Adicione ao PR um arquivo novo em `releases/<assunto>.md`, com nome único e sem número de versão. Use `releases/legion-communication.md` no repositório como exemplo. Escreva em português para quem instala o pacote.

```md
## Título que descreve a mudança

Explique o que mudou, quem é afetado e o efeito no uso. Inclua limitações relevantes.

### Como atualizar

Indique o que aplicar, o que preservar e como verificar. Se nenhuma ação for necessária, diga isso.
```

A CI confere o arquivo novo, o título, o resumo e a orientação de atualização. Para revisar `dist/notas.md` após o commit, execute `python3 scripts/pacote.py v0.0.0 --base "$(git merge-base origin/main HEAD)"`. O pacote usa a nota e o rodapé da revisão testada. A publicação acrescenta os links da versão anterior, quando houver, e do PR. Não edite notas de versões anteriores para anunciar uma mudança nova.

### Publicação automática

O [GitHub Actions](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml) testa o ZIP nos PRs para a `main` e nos pushes para essa branch. Só o merge de um PR na `main` inicia a publicação. A CI exige o patch seguinte ao manifesto da base ou, na primeira versão do plugin, à última tag estável alcançável pela base. O manifesto, a tag e o ZIP usam a versão do mesmo commit integrado.

Após validar o pacote na `main`, o workflow confirma na API do GitHub que o SHA do push corresponde ao merge de um PR para essa branch. Um push direto encerra o fluxo após a validação.

O job de publicação roda em fila. Ele testa a instalação em uma pasta temporária, cria a tag e envia o ZIP e o SHA-256 para um rascunho. Se o envio falhar, reexecute o job **Publicar versão** no mesmo evento. Ele reutiliza a tag e o rascunho da revisão e preserva releases já publicadas.

Os scripts de publicação ficam no repositório Git. Na raiz do clone, gere o pacote do último commit em `dist/`, simule a publicação e valide os contratos do plugin, a instalação em diretórios temporários e os filtros de leitura das integrações.

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar-release.sh
node --test scripts/*.test.mjs
python3 scripts/testar-plugin.py
python3 scripts/testar-painel.py
orca plugin check . --json
```

## Licença

O código próprio do Legion usa a [licença MIT](LICENSE). As [atribuições e licenças de terceiros](skills/NOTICE.md) continuam aplicáveis aos respectivos componentes.
