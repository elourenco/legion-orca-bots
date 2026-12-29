<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/legion-subagentes.svg#static">
  <img src="docs/assets/legion-subagentes.svg" width="100%" alt="Legion para Orca · Pedido, plano, sua aprovação, implementação, provas e merge">
</picture>

# Legion para Orca

**Uma equipe de agentes de IA que combina o resultado com você, prova o que entregou e acompanha o PR até o merge.**

Você descreve a mudança no chat. O Legion escreve a especificação, coordena especialistas em um ou vários repositórios, roda os testes do projeto e traz o código para a sua revisão. O plano e a publicação só andam com a sua aprovação.

[![Versão](https://img.shields.io/github/v/release/elourenco/legion-orca-bots?label=vers%C3%A3o&color=0f766e)](https://github.com/elourenco/legion-orca-bots/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/elourenco/legion-orca-bots/orca.yml?branch=main&label=CI&color=0f766e)](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml)
![Orca 1.4.313+](https://img.shields.io/badge/Orca-1.4.313%2B-0f766e)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-0f766e)](LICENSE)

**[Instalar pelo catálogo do Orca](https://orca.dev/plugins/elourenco/legion-orca-bots)** · [Primeiro pedido](#primeiro-pedido) · [Como funciona por dentro](#como-funciona-por-dentro) · [Limites](#limites)

![QA e revisão trabalhando em paralelo em uma entrega, com dois de três critérios comprovados](plugin/tela-fluxo.png)

## O que muda no seu dia

| Com um agente solto | Com o Legion |
| --- | --- |
| Você descobre o que foi entendido lendo o diff. | Você aprova requisitos numerados antes de existir código. |
| "Pronto, testei" é uma frase do agente. | O Legion roda os comandos de teste do projeto e guarda o código de saída. |
| Quem escreveu avalia o próprio trabalho. | QA e Reviewer avaliam a mesma revisão, em sessões separadas. |
| O diff mistura o que você pediu com o que apareceu no caminho. | Os arquivos aparecem por requisito, e o que sobrou fica em **Sem requisito**. |
| O trabalho acaba quando o PR abre. | A entrega segue até o merge, com comentários e conflitos à vista. |

## Veja por dentro

| [![Lista de entregas agrupadas pelo que precisa de você](plugin/tela-entregas.png)](plugin/tela-entregas.png) | [![Especificação com requisitos numerados e uma dúvida respondida com botões](plugin/tela-documentos.png)](plugin/tela-documentos.png) |
| :---: | :---: |
| **Entregas em paralelo**, em um ou mais projetos | **Especificação** com critérios que podem ser provados |
| [![Revisão de código com os arquivos agrupados por requisito](plugin/tela-revisao.png)](plugin/tela-revisao.png) | [![Entrega com o PR aberto e a escolha do que corrigir](plugin/tela-pr.png)](plugin/tela-pr.png) |
| **Revisão** pelo requisito que cada arquivo atende | **PR** acompanhado até o merge |
| [![Lista de especialistas e a escolha de agente, modelo e esforço](plugin/tela-equipe.png)](plugin/tela-equipe.png) | [![Consulta respondida em partes, com um achado que vira entrega](docs/assets/legion-consulta.png)](docs/assets/legion-consulta.png) |
| **Equipe** com agente e modelo por especialista | **Consulta** em leitura, com resposta em partes |

*Painel real com dados fictícios. Clique em uma imagem para ampliar.*

## O dia a dia

Você entra em quatro momentos: faz o pedido, aprova o plano, revisa o código e publica. Entre um e outro, o Legion trabalha e avisa em **Precisa de você** quando depende de uma decisão.

[![Uma entrega em nove passos: você faz o pedido, o Legion escolhe a rota, os especialistas escrevem a especificação e o plano, você aprova, eles implementam, QA e revisão avaliam em paralelo, você revisa o diff e publica, e o Legion segue o PR até o merge](docs/assets/dia-a-dia.svg)](docs/assets/dia-a-dia.svg)

Uma **Consulta** termina com a resposta e um **Plano** termina com os documentos. [Versão HTML offline](docs/dia-a-dia.html)

## Instalação

| Requisito | Para quê |
| --- | --- |
| **Orca Desktop 1.4.313+** com a CLI local | Painel, bots e workers dos especialistas |
| **Node.js** com `node:sqlite` | Coordenador e registro local das entregas |
| **Python 3.9+** | Ativação do orquestrador |
| **Git** | Branches, revisão e publicação |
| **`gh` autenticada** (opcional) | Criar e ler PRs no GitHub.com |

1. No Orca, abra **Plugins → Buscar plugins**, instale **Legion**, de **elourenco**, e confira os acessos pedidos. Também dá para [instalar por pasta ou URL Git](docs/plugin.md#instalação).
2. Siga o setup: **Orquestrador → Projetos → Equipe → Resumo**. Ele encontra os bots e os projetos do computador e já traz uma equipe de oito perfis. Para mudar agente, modelo, esforço, skills ou MCPs, toque em um perfil.
3. Escolha **Configurar tudo**. O Legion faz backup do bot, instala as instruções do orquestrador e confere projetos e agentes. **Começar** abre o Fluxo.

O Legion não pede chave de API. Cada especialista usa a conta que o Orca já tem para aquele agente: Claude, Codex, Antigravity, Grok, OpenCode ou qualquer outro que o Orca saiba iniciar. O painel segue o idioma do Orca, em 11 idiomas.

Depois de atualizar o plugin, toque em **Atualizar o orquestrador** no Fluxo se o aviso aparecer.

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

[![Arquitetura: painel, chat e workers no Orca; registro, coordenador e provas no Legion; worktree e provedor Git](docs/assets/arquitetura.svg)](docs/assets/arquitetura.svg)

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

UX, documentação e testes automatizados pelo QA entram quando o pedido precisa. As rotas são grafos editáveis, com versão, simulação e limite de paralelismo. [Rotas e dependências](docs/rotas.md)

### A equipe

| Especialista | Papel | Altera arquivos |
| --- | --- | :---: |
| **Orchestrator** | Recebe o pedido, coordena e confere o aceite | |
| **Researcher** | Investiga código, tickets e PRs | |
| **Product Designer** | Propõe a experiência e revisa a interface | |
| **Planner** | Escreve a especificação e o plano | |
| **Developer** | Implementa o plano aprovado | ✓ |
| **Technical Writer** | Mantém a documentação | ✓ |
| **QA Engineer** | Prova os critérios e, se você pedir, automatiza testes | opcional |
| **Reviewer** | Revisa o diff e aponta riscos | |

Cada perfil tem agente, modelo, esforço, instruções, skills, MCPs e caminhos autorizados. O pacote traz 40 skills, e você pode criar perfis próprios. [Equipe e perfis](docs/equipe.md)

### Graph: o mapa do código

A aba **Graph** reúne os projetos da equipe em um índice só. O bot e os especialistas consultam símbolos, chamadas e rotas antes de varrer arquivos. Você escolhe os projetos por chave, e o Legion sincroniza sozinho. É opcional e vem desligado nas equipes que já existem. [Como funciona](docs/codegraph.md)

[![Aba Graph com o grafo da equipe, a fila de sincronização e as chaves por projeto](docs/assets/legion-graph.png)](docs/assets/legion-graph.png)

### Publicação em qualquer provedor

**Publicar** cria os commits, envia as branches e abre os PRs com uma autorização. **Passo a passo** separa cada parte.

| | GitHub.com com `gh` | GitLab, Azure DevOps, Bitbucket, Gitea e GitHub Enterprise | Outro remoto Git |
| --- | :---: | :---: | :---: |
| Commits e envio da branch | ✓ | ✓ | ✓ |
| Criação do PR | ✓ | Página aberta já preenchida | Manual |
| Detecção do merge pelo Git, com squash | ✓ | ✓ | ✓ |
| Comentários, verificações e conflitos | ✓ | | |

**Corrigir** leva os comentários que você escolher de volta ao Developer. A nova versão passa outra vez por testes, QA, revisão e pela sua aprovação antes de atualizar o mesmo PR. O Legion não responde comentários, não faz merge e não faz deploy.

## Dados e segurança

- **Local:** entregas, documentos e recibos ficam em `~/.orca/legion/state.sqlite`. O Legion não tem servidor nem telemetria.
- **Segredos:** textos com formato de credencial são recusados nos briefings, relatórios e documentos.
- **Texto de fora:** comentários de PR chegam ao Developer marcados como conteúdo de terceiros, depois da sua leitura.
- **MCPs:** cada especialista recebe só os que você marcou, em leitura. [Política de MCPs](docs/politica-mcp.md)
- **Auditoria:** a trilha de decisões é conferida pelo diagnóstico. Um registro alterado aparece como erro.
- **Testes do projeto:** opcionalmente rodam sem as variáveis de ambiente com nome de segredo.
- **Diagnóstico:** diz o que o Legion aplica, o que confere depois e o que é só instrução para o agente. [Diagnóstico, consumo e segurança](docs/diagnostico.md)

## Limites

- As regras de arquivo, rede e MCP chegam ao agente como instrução. O Legion detecta arquivos fora do combinado, mas não isola o processo. O isolamento depende do agente e das permissões do Orca.
- O uso e os testes são no macOS. No Linux a ativação é aceita, mas o trabalho dos especialistas ainda não foi validado.
- O ciclo completo foi testado com dados simulados. A correção de um PR aberto e os provedores além do GitHub ainda não passaram por uma entrega real.
- O Orca não informa tokens por sessão. O Legion lê os registros locais do Claude Code e do Codex. Para os outros agentes, o consumo é estimado pelo tamanho do briefing.
- A leitura do consumo e as portas ocupadas foram conferidas neste computador, com o Orca 1.4.324. Outra versão ou outro diretório de configuração do agente podem deixar a medição sem dados, e o diagnóstico avisa.

[Limites e recuperação](docs/plugin.md#limites-e-recuperação)

## Desenvolvimento

O plugin é JavaScript em módulos nativos, sem dependências nem etapa de build.

```sh
git clone https://github.com/elourenco/legion-orca-bots.git
cd legion-orca-bots
orca plugin dev load "$PWD"     # carrega a pasta no Orca e recarrega a cada mudança
node --test scripts/*.test.mjs  # testes automáticos
python3 scripts/testar-plugin.py
```

`plugin/worker.mjs` é a entrada do worker, `plugin/coordinator.mjs` recebe os comandos do orquestrador e `plugin/index.html` abre o painel. Os testes de tela usam Playwright (`scripts/testar-*.mjs`). [Validação, imagens e publicação](docs/publicacao.md)

## Guias

| Guia | Conteúdo |
| --- | --- |
| [Plugin no Orca](docs/plugin.md) | Instalação, navegação, permissões e recuperação |
| [Orquestração de entregas](docs/orquestracao.md) | Estratégias, aprovação e aceite |
| [Equipe e perfis](docs/equipe.md) | Especialistas, skills e migração |
| [Fontes de skills](docs/fontes.md) | Consulta, aprovação e vínculo de skills externas |
| [Rotas](docs/rotas.md) | Editor, condições e simulação |
| [Graph](docs/codegraph.md) | Índice do código da equipe, fila, consulta e memória |
| [Diagnóstico, consumo e segurança](docs/diagnostico.md) | Correção assistida, limites de tokens, trilha de auditoria, vários projetos e modelos |
| [Provedores](docs/provedores.md) | Como cada agente é iniciado |
| [Cartões no chat](docs/mcp-app.md) | Documentos e andamento dentro da conversa |
| [Subagentes](docs/subagentes.md) | Contratos do coordenador |
| [Benchmark](docs/benchmark.md) | Comparação controlada com um agente enxuto |
| [Instalação offline](docs/instalacao.md) | Pacote, prévia por hash e recuperação |

[Licença MIT](LICENSE) · [Créditos das skills](skills/NOTICE.md) · [Referência offline dos perfis](Referencia.html)
