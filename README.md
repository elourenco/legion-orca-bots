<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/legion-subagentes.svg#static">
  <img src="docs/assets/legion-subagentes.svg" width="100%" alt="Legion, plugin para o Orca. Uma equipe de agentes que conhece o seu código e lembra das decisões. No desenho, o bot liga os sete especialistas ao grafo do código e à memória.">
</picture>

# Legion para Orca

**Peça uma mudança no chat e acompanhe o que foi implementado, testado e integrado em cada projeto.**

O Legion coordena oito perfis de agentes no Orca. A equipe consulta o grafo do código e a memória do projeto, prepara um plano e mostra o diff por requisito. Você decide quando aplicar a correção e o que publicar.

[![Versão](https://img.shields.io/github/v/release/elourenco/legion-orca-bots?label=vers%C3%A3o&color=0f766e)](https://github.com/elourenco/legion-orca-bots/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/elourenco/legion-orca-bots/orca.yml?branch=main&label=CI&color=0f766e)](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml)
![Orca 1.4.313+](https://img.shields.io/badge/Orca-1.4.313%2B-0f766e)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-0f766e)](LICENSE)

**[Instalar pelo catálogo do Orca](https://orca.dev/plugins/elourenco/legion-orca-bots)** · [Novidades da v1.2.0](#novidades-da-v120) · [Telas](#veja-por-dentro) · [Equipe](#uma-equipe-com-papéis-separados) · [Grafo e memória](#o-grafo-do-código-com-a-memória) · [No Orca](#o-que-o-legion-usa-do-orca) · [Primeiro pedido](#primeiro-pedido) · [Limites](#limites)

![Órbita com QA e Reviewer trabalhando em paralelo e os critérios da entrega](plugin/tela-fluxo.png)

## Novidades da v1.2.0

### Três pedidos para o mesmo PR

| O que você escreve no chat | O que o Legion faz |
| --- | --- |
| “Revise o PR #42 da API, sem alterar nada.” | O Reviewer devolve o parecer com localização, impacto e evidências. O código e as discussões ficam intactos. |
| “Resolva o conflito do PR #42 da API com a main.” | Confere o repositório, a origem e a base. Apresenta o diagnóstico e aguarda sua autorização para corrigir e testar na branch do PR. |
| “Trate o review do PR #42 e responda aos comentários.” | Organiza os pontos, prepara as correções e mostra as respostas para aprovação em lote. As divergências ficam abertas. |

No GitHub, você pode autorizar a resolução de cada thread atendida. O Legion confere a discussão antes e depois de resolvê-la. Se chegar outro comentário nesse intervalo, ele só reabre a thread quando o lote permitir e houver prova de que o próprio Legion acabou de fechá-la.

[![PR do GitHub com duas respostas em lote. Uma thread será resolvida e a outra continuará aberta.](plugin/tela-pr.png)](plugin/tela-pr.png)

### Acompanhe sem perder o contexto

- **Chat e Tasks.** Envie uma tarefa ao bot ou faça o pedido no chat. Com referência, intenção e escopo equivalentes, o Legion reutiliza a entrega ativa. O chat de origem concentra os marcos e decisões. Quando o cliente não comprova a autorização, **Abrir confirmação** leva à decisão no painel.
- **Órbita.** Só a etapa em curso se mexe no anel. Abra um critério para conferir, em uma tela própria, a prova, quem trabalhou, os arquivos e o histórico de evidências, com as ações no topo. Uma nova execução preserva os resultados anteriores. Se o Orca confirmar que o pedido de início de um especialista não foi enviado, o Legion pode reenviá-lo uma vez com a mesma identidade.
- **Testes por revisão.** Com dependências confirmadas e provas válidas, repita os testes das partes afetadas e de seus dependentes. Sem essa comprovação ou em entregas de alta criticidade, execute a suíte aplicável completa.
- **Preparar publicação.** Os commits são agrupados por resultado. A equipe pode chamar o Developer para propor os grupos. Cada recibo registra o SHA, os pais e a árvore. Consulte as [políticas de publicação e integração](#publicação-e-integração).

## Uma equipe com papéis separados

Quem planeja não implementa, e quem implementa não aprova o próprio trabalho. A equipe já vem montada com oito perfis:

| Especialista | Papel | Altera arquivos |
| --- | --- | :---: |
| **Orchestrator** | Recebe o pedido, coordena e confere o aceite | |
| **Researcher** | Investiga código, tickets e PRs | |
| **Product Designer** | Propõe a experiência e revisa a interface | |
| **Planner** | Escreve a especificação e o plano | |
| **Developer** | Implementa o plano aprovado e prepara a publicação | ✓ |
| **Technical Writer** | Mantém a documentação | ✓ |
| **QA Engineer** | Prova os critérios e, se você pedir, automatiza testes | opcional |
| **Reviewer** | Revisa o diff e aponta riscos | |

Cada perfil tem agente, modelo, esforço, instruções, skills, MCPs e caminhos autorizados. Dá para planejar com um modelo e revisar com outro. Você também pode criar perfis próprios. [Equipe e perfis](docs/equipe.md) · [Ver o editor do Developer](plugin/tela-equipe.png)

## O grafo do código, com a memória

O grafo mostra **como o código está hoje**: símbolos, chamadas, rotas e o que uma mudança afeta, com todos os projetos da equipe em um índice só. A memória guarda **por que ele é assim**: as decisões que você registrou e aprovou. O bot consulta os dois juntos.

[![Uma pergunta no chat do bot é cruzada com o grafo do código e com a memória da equipe; o bot responde com os dois, e os especialistas recebem as memórias aprovadas](docs/assets/grafo-memoria.svg)](docs/assets/grafo-memoria.svg)

- **Pergunte sem abrir uma entrega.** "Quem chama isto?" é respondido na conversa, com arquivo e linha.
- **Decida uma vez.** A memória entra em **Configuração → Memória** e só vale depois da sua aprovação. Cada etapa recebe até dez, começando pelas mais recentes.
- **Transforme correção em aprendizado.** Um aprendizado aprovado vale para o projeto e o perfil que você escolher. É opcional.
- **Veja o raio-x de cada projeto.** A aba **Graph** mostra rotas, funções, os símbolos mais usados e as memórias que citam o projeto.

[![Aba Graph com o grafo da equipe e a fila de sincronização, ao lado do raio-x de um projeto com os símbolos mais usados e a memória da equipe](docs/assets/legion-graph.png)](docs/assets/legion-graph.png)

O bot mantém a memória própria que já tem no Orca. O Legion não lê nem altera esse arquivo: ele acrescenta a memória da equipe. O Graph é opcional, usa o [CodeGraph](https://github.com/colbymchenry/codegraph) no seu computador e sincroniza sozinho com o Orca aberto. [Como funciona](docs/codegraph.md)

## O que o Legion usa do Orca

O Legion não traz outro chat, outro terminal nem outra conta. Ele organiza o que o Orca já oferece:

| No Orca | Com o Legion |
| --- | --- |
| **Bots e chat** | O orquestrador é um bot seu. O pedido no chat vira um item e uma entrega acompanhada. |
| **Workers** | Cada etapa é uma tarefa do Orca, em uma sessão própria, com o agente, o modelo e o esforço do perfil. |
| **Contas e agentes** | Claude, Codex, Antigravity, Grok, OpenCode ou outro que o Orca saiba iniciar. O Legion não pede chave de API. |
| **Worktrees** | Uma por projeto. Se o pedido não disser a base, vale a que o repositório tem no Orca. O prefixo das branches e o setup do projeto também podem seguir o Orca. |
| **Ferramentas do bot** | O grafo do código entra como ferramenta MCP do bot. Um [cartão no chat](docs/mcp-app.md) com o andamento é opcional. |
| **Abas e editor** | Especificação e revisão abrem em abas centrais. **Editar no Orca** abre o arquivo na linha do comentário. |
| **Portas** | Quem escreve ou testa é avisado das portas ocupadas por outros workspaces. |
| **Painel, barra de status e comandos** | Fluxo, Equipe e Graph ao lado da conversa, no idioma do Orca, em 11 idiomas. |

## Veja por dentro

As telas mostram a mesma equipe fictícia em diferentes momentos. Clique em uma imagem para ampliar.

| [![Lista de entregas agrupadas pelo que precisa de você](plugin/tela-entregas.png)](plugin/tela-entregas.png) | [![Especificação com requisitos numerados e uma dúvida respondida com botões](plugin/tela-documentos.png)](plugin/tela-documentos.png) |
| :---: | :---: |
| **Entregas em paralelo**, em um ou mais projetos | **Especificação** com critérios que podem ser provados |
| [![Revisão de código com os arquivos agrupados por requisito](plugin/tela-revisao.png)](plugin/tela-revisao.png) | [![Consulta respondida em partes, com um achado que vira entrega](docs/assets/legion-consulta.png)](docs/assets/legion-consulta.png) |
| **Revisão** pelo requisito que cada arquivo atende | **Consulta** em leitura, com resposta em partes |

### Evidências por critério

Abra um resultado para comparar o que foi implementado com o que o QA conseguiu comprovar. O histórico conserva as tentativas anteriores quando o código muda.

[![Critérios de aceite e evidências por especialista](docs/assets/legion-etapas.png)](docs/assets/legion-etapas.png)

### Dependências da entrega

O grafo da entrega mostra quais etapas podem começar agora. Neste exemplo, QA e Reviewer conferem a mesma revisão em paralelo. O orquestrador aguarda os dois pareceres antes de avançar.

[![Grafo de execução da busca por nome com QA e revisão em paralelo](docs/assets/legion-dependencias.png)](docs/assets/legion-dependencias.png)

## O dia a dia

Em uma entrega de código, você faz o pedido, aprova o plano, revisa o diff e autoriza a publicação. Entre um e outro, o Legion trabalha e avisa em **Precisa de você** quando depende de uma decisão.

[![Uma entrega em nove passos: você faz o pedido, o Legion escolhe a rota, os especialistas escrevem a especificação e o plano com o grafo e a memória, você aprova, eles implementam, QA e revisão avaliam em paralelo, você revisa o diff e publica, e o Legion segue o PR até o merge](docs/assets/dia-a-dia.svg)](docs/assets/dia-a-dia.svg)

Uma **Consulta** termina com a resposta e um **Plano** termina com os documentos. [Versão HTML offline](docs/dia-a-dia.html)

## Instalação

| Requisito | Para quê |
| --- | --- |
| **Orca Desktop 1.4.313+** com a CLI local | Painel, bots e workers dos especialistas |
| **Node.js** com `node:sqlite` | Coordenador e registro local das entregas |
| **Python 3.9+** | Ativação do orquestrador |
| **Git** | Branches, revisão e publicação |
| **npm** (opcional) | Instalar o CodeGraph, usado pelo Graph. Cerca de 300 MB na pasta do Legion |
| **`gh` autenticada** (opcional) | Consultar PRs, publicar respostas e acompanhar a CI no GitHub.com |
| **`glab` autenticada** (opcional) | Ler merge requests e pipelines no GitLab |

1. No Orca, abra **Plugins → Buscar plugins**, instale **Legion**, de **elourenco**, e confira os acessos pedidos. Também dá para [instalar por pasta ou URL Git](docs/plugin.md#instalação).
2. Siga o setup: **Orquestrador → Projetos → Equipe → Resumo**. Ele encontra os bots e os projetos do computador e já traz a equipe de oito perfis. Toque em um perfil para mudar agente, modelo, esforço, skills ou MCPs. No Resumo de uma equipe nova, o Graph vem ligado, e você pode desligar.
3. Escolha **Configurar tudo**. O Legion faz backup do bot, instala as instruções do orquestrador e confere projetos e agentes. **Começar** abre o Fluxo.

**Ao atualizar para a v1.2.0**, faça backup do estado e dos bots. Confira a prévia de **Atualizar o orquestrador** no Fluxo antes de aplicar novas instruções. A skill `legion-git-specialist` mantém compatibilidade com o nome anterior `legion-pull-request`. As personalizações da equipe devem ser conferidas na prévia. Nas equipes que já existem, o Graph vem desligado: ligue os projetos na aba **Graph**.

<details>
<summary>Atualizando da série 0.x</summary>

Antes de salvar a primeira equipe com raízes explícitas, reconcilie tentativas pendentes, faça um backup consistente do SQLite com o WAL e atualize o plugin e os coordenadores em conjunto. Essa gravação ativa o formato v2. Para voltar ao binário anterior, será preciso restaurar uma cópia compatível. [Migração e recuperação](docs/compatibilidade.md#seleção-de-projetos-e-banco-v2)

</details>

## Primeiro pedido

Escreva no chat do orquestrador, do seu jeito:

> Planeje uma busca de convidados por nome no aplicativo e na API. Ignore diferenças de acentuação e preserve o filtro de presença ao limpar a busca. Inclua testes para nomes repetidos e aguarde minha aprovação.

Se quiser escolher até onde o Legion vai, comece com **Consulta:**, **Plano:** ou **Entrega:**. **Ajuda Legion** lista os formatos e **status** mostra o andamento.

**Para experimentar sem iniciar agentes**, abra **Fluxo → + Nova entrega** e descreva o pedido. A prévia mostra a rota, quem vai trabalhar e o que roda em paralelo. Nada começa antes de **Enviar ao chat do bot**.

## Como funciona por dentro

[![Arquitetura: painel, bot, workers e worktree no Orca; registro com memória, coordenador, grafo do código e provas no Legion; provedor Git depois da sua aprovação](docs/assets/arquitetura.svg)](docs/assets/arquitetura.svg)

O orquestrador conversa com você, mas não guarda o estado da entrega: ele chama o coordenador, que decide a próxima etapa pelo registro. O chat e o painel leem o mesmo banco local.

### Garantias e como são aplicadas

| Garantia | Como |
| --- | --- |
| A aprovação vale para uma versão exata | Ela fica presa ao hash da especificação e do plano daquela versão. Mudou o documento, a aprovação recomeça. |
| Nenhuma escrita antes do plano aprovado | O coordenador recusa iniciar uma etapa de escrita sem uma aprovação válida. |
| QA e revisão olham o mesmo código | A revisão é fixada por projeto, com uma impressão digital do checkout. Mudou o código, os pareceres deixam de valer. |
| Quem fez não avalia | QA, Reviewer e Design gravam o próprio veredito. Um veto não vira aprovação no caminho. |
| Teste é código de saída | O Legion roda os comandos que você definiu ou aceitou para o projeto, fora da sessão do agente. |
| Mudança fora do combinado aparece | O Git mede os arquivos antes e depois de cada etapa. Um arquivo fora dos caminhos autorizados faz a etapa falhar, com a lista. |
| Repetir não duplica | Cada ação tem um identificador e um recibo. Uma resposta perdida é reconciliada antes de tentar de novo. |
| O consumo tem teto | Limites por entrega, etapa, perfil e período. A sessão que passa do limite da etapa é parada, e novas sessões são recusadas. |
| O que foi decidido fica registrado | Aprovações, sessões, recusas e passos de publicação ficam numa trilha só de acréscimo, com cada registro preso ao anterior. |

### Rotas por risco

O risco do pedido define quem participa. Estas são as rotas originais para um projeto:

| Rota | Quando | Etapas | Sessões |
| --- | --- | --- | ---: |
| **Consulta** | Só leitura | O orquestrador lê e responde | 0 |
| **Simples** | Ajuste local e reversível | Plano curto → **você** → Developer → QA e Reviewer | 3 |
| **Média** | Mudança de comportamento ou contrato | Planner → **você** → Developer → QA e Reviewer | 4 |
| **Complexa** | Integração, dados ou migração | Planner → **você** → Developer com QA preparando cenários → QA e Reviewer | 5 |
| **Crítica** | Risco alto | Planner → Reviewer na arquitetura → **você** → Developer com QA → QA e Reviewer | 6 |

UX, documentação e testes automatizados pelo QA entram quando o pedido precisa. Você pode editar as rotas, com versão, simulação e limite de paralelismo. [Rotas e dependências](docs/rotas.md)

### Publicação e integração

**Publicar** autoriza as operações exibidas no lote. **Passo a passo** separa commit, push e criação do PR. Quando já existe um PR vinculado, a correção atualiza a branch de origem.

| Operação | GitHub.com com `gh` | GitLab com `glab` | Outros remotos Git |
| --- | --- | --- | --- |
| Commit e push autorizados | Sim | Sim | Sim |
| Criação de PR ou MR | Pelo Legion | Pela página do provedor | Pela página do provedor ou manual |
| Leitura de discussões e CI | Sim | Sim | Depende do provedor |
| Publicação de respostas e resolução de threads | Por lote aprovado | Manual | Manual |

O encerramento automático exige confirmação da integração de todos os PRs obrigatórios e das verificações da revisão correta. Se faltar uma página de resultados ou o provedor ficar indisponível, a entrega permanece pendente. Arquivos iguais na base não comprovam o merge de um PR.

A equipe pode exigir CI da base ou confirmação de deploy ou homologação para o SHA integrado. O Legion não inicia merge nem deploy. Uma issue do GitHub vinculada explicitamente ao mesmo repositório pode ser fechada após a integração, com sua autorização ou conforme a política da equipe. [Detalhes e limites](docs/plugin.md)

## Dados e segurança

- **Local:** entregas, documentos, memória da equipe e recibos ficam em `~/.orca/legion/state.sqlite`, e o grafo, em `~/.orca/legion/codegraph`. O Legion não tem servidor nem telemetria e desliga a do CodeGraph.
- **Segredos:** textos com formato de credencial são recusados nos briefings, relatórios e documentos.
- **Texto de fora:** comentários de PR chegam ao Developer marcados como conteúdo de terceiros, depois da sua leitura.
- **MCPs:** cada especialista recebe só os que você marcou, em leitura. [Política de MCPs](docs/politica-mcp.md)
- **Auditoria:** a trilha de decisões é conferida pelo diagnóstico. Um registro alterado aparece como erro.
- **Testes do projeto:** opcionalmente rodam sem as variáveis de ambiente com nome de segredo.
- **Diagnóstico:** diz o que o Legion aplica, o que confere depois e o que é só instrução para o agente. [Diagnóstico, consumo e segurança](docs/diagnostico.md)

## Limites

- As regras de arquivo, rede e MCP chegam ao agente como instrução. O Legion detecta arquivos fora do combinado, mas não isola o processo. O isolamento depende do agente e das permissões do Orca.
- O grafo mostra a branch aberta em cada pasta e associa nomes por aproximação. Use para saber onde olhar e confirme no código. Não há garantia de ganho em tokens ou tempo.
- QA e Reviewer não recebem o grafo, porque avaliam a revisão fixada da entrega.
- O uso e os testes são no macOS. No Linux a ativação é aceita, mas o trabalho dos especialistas ainda não foi validado.
- A leitura de equipes e a prévia de rotas foram verificadas no Orca 1.4.328. Os testes de respostas, resolução de threads e recuperação de publicação usaram provedores simulados e repositórios descartáveis. A homologação com um PR real está pendente.
- O Orca não informa tokens por sessão. O Legion lê os registros locais do Claude Code e do Codex. Para os outros agentes, o consumo é estimado pelo tamanho do briefing.
- A leitura do consumo e as portas ocupadas foram conferidas neste computador, com o Orca 1.4.324. Outra versão ou outro diretório de configuração do agente podem deixar a medição sem dados, e o diagnóstico avisa.

[Limites e recuperação](docs/plugin.md#limites-e-recuperação)

## Desenvolvimento

O plugin é JavaScript em módulos nativos, sem dependências nem etapa de build.

```sh
git clone https://github.com/elourenco/legion-orca-bots.git
cd legion-orca-bots
orca plugin dev load "$PWD"     # carrega a pasta no Orca e recarrega a cada mudança
bash scripts/testar.sh          # testes automáticos, sem navegador
```

`plugin/worker.mjs` é a entrada do worker, `plugin/coordinator.mjs` recebe os comandos do orquestrador e `plugin/index.html` abre o painel. Os testes de tela usam Playwright e rodam com `bash scripts/testar.sh --tela`. [Validação, imagens e publicação](docs/publicacao.md)

## Guias

| Guia | Conteúdo |
| --- | --- |
| [Plugin no Orca](docs/plugin.md) | Instalação, navegação, permissões e recuperação |
| [Orquestração de entregas](docs/orquestracao.md) | Estratégias, aprovação e aceite |
| [Equipe e perfis](docs/equipe.md) · [Ver o editor do Developer](plugin/tela-equipe.png) | Especialistas, skills e migração |
| [Fontes de skills](docs/fontes.md) | Consulta, aprovação e vínculo de skills externas |
| [Rotas](docs/rotas.md) | Editor, condições e simulação |
| [Graph](docs/codegraph.md) | Grafo do código, fila, raio-x e busca junto da memória |
| [Diagnóstico, consumo e segurança](docs/diagnostico.md) | Correção assistida, limites de tokens, trilha de auditoria, vários projetos e modelos |
| [Provedores](docs/provedores.md) | Como cada agente é iniciado |
| [Cartões no chat](docs/mcp-app.md) | Documentos e andamento dentro da conversa |
| [Subagentes](docs/subagentes.md) | Contratos do coordenador |
| [Benchmark](docs/benchmark.md) | Comparação controlada com um agente enxuto |
| [Instalação offline](docs/instalacao.md) | Pacote, prévia por hash e recuperação |

[Licença MIT](LICENSE) · [Créditos das skills](skills/NOTICE.md) · [Referência offline dos perfis](Referencia.html)
