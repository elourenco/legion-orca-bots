<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/legion-subagentes.svg#static">
  <img src="docs/assets/legion-subagentes.svg" width="100%" alt="Legion para Orca · Pedido, plano, aprovação humana, implementação, QA, revisão e aceite">
</picture>

# Legion para Orca

**Do pedido no chat ao pull request, acompanhe a entrega dentro do Orca.** O Legion reúne especialistas de IA para planejar, implementar e testar mudanças em um ou vários repositórios. Você revisa o plano, acompanha o trabalho em paralelo e decide o que publicar.

**[Instalar pelo catálogo do Orca](https://orca.dev/plugins/elourenco/legion-orca-bots)** · [Baixar o ZIP da versão mais recente](https://github.com/elourenco/legion-orca-bots/releases/latest) · [Ver requisitos](#instalação)

## Por dentro do Legion

> “Quero que o app envie os convites quando a conexão voltar, sem duplicar nenhum envio.”

Com um pedido assim, você pode escolher quem participa da entrega, comentar a regra de reconexão na especificação e acompanhar o desenvolvimento enquanto o QA prepara os testes. O painel segue o bot aberto na lateral do Orca: selecione o bot e o Fluxo mostra as entregas da equipe dele, várias ao mesmo tempo.

| [Selecione o bot](docs/assets/legion-sem-bot.png) | [Acompanhe as entregas em paralelo](docs/assets/legion-entregas.png) | [Detalhe uma entrega](docs/assets/legion-fluxo.png) |
| :---: | :---: | :---: |
| [![Tela Nenhum bot selecionado: uma barra lateral em miniatura escolhe um bot e o fluxo da equipe aparece ao lado, com atalhos para as equipes](docs/assets/legion-sem-bot.png)](docs/assets/legion-sem-bot.png) | [![Modo Agora com uma decisão pendente e duas entregas em andamento, com as etapas em colunas por onda](docs/assets/legion-entregas.png)](docs/assets/legion-entregas.png) | [![Desenvolvedor e QA ativos em paralelo, com etapas, tempo e consumo de tokens](docs/assets/legion-fluxo.png)](docs/assets/legion-fluxo.png) |
| **[Escolha a equipe](docs/assets/legion-equipes.png)** | **[Monte sua equipe](docs/assets/legion-equipe.png)** | **[Revise a especificação](docs/assets/legion-documentos.png)** |
| [![Lista de equipes na aba Equipe, com projetos, bot e estado de cada uma](docs/assets/legion-equipes.png)](docs/assets/legion-equipes.png) | [![Orquestrador e sete especialistas conectados no painel Equipe](docs/assets/legion-equipe.png)](docs/assets/legion-equipe.png) | [![Trecho selecionado para comentar no chat e critérios de aceite para o envio offline](docs/assets/legion-documentos.png)](docs/assets/legion-documentos.png) |

*Capturas do plugin com dados de demonstração. Clique em uma tela para ampliar.*

**[Experimente com uma primeira demanda](#primeira-demanda)** · [Veja como revisar o código e abrir PRs](#revisão-e-publicação)

## O dia a dia

Você entra em quatro momentos: faz o pedido, aprova o plano, revisa o diff e autoriza a publicação. Entre um e outro, o Legion coordena os especialistas e avisa em **Fluxo → Precisa de você** quando depende de uma decisão sua.

[![Uma entrega no dia a dia, em nove passos: você faz o pedido, o Legion escolhe a rota, os especialistas escrevem a especificação e o plano, você aprova, eles implementam, QA e revisão avaliam em paralelo, você revisa o diff e autoriza os PRs, e o Legion abre um por projeto](docs/assets/dia-a-dia.svg)](docs/assets/dia-a-dia.svg)

O diagrama mostra um pedido de **Entrega**. Uma **Consulta** termina com a resposta e um **Plano** termina com os documentos para revisão. [Versão HTML offline](docs/dia-a-dia.html) · [Formatos de pedido](#primeira-demanda)

## Instalação

Use o **Orca Desktop 1.4.313 ou posterior**, a CLI local do Orca, Git, Python 3.9+ para ativação e Node.js com suporte a `node:sqlite` para o coordenador. A ativação atende macOS e Linux. O despacho de especialistas no Linux permanece bloqueado até a validação do isolamento nesse sistema.

> **Atualizando da série 0.x?** Antes de salvar a primeira equipe com raízes explícitas, reconcilie tentativas pendentes, faça um backup consistente do SQLite com o WAL e atualize o plugin e os coordenadores em conjunto. Essa gravação ativa o formato v2. Para voltar ao binário anterior, será preciso restaurar uma cópia compatível e reconciliar os efeitos posteriores. [Migração e recuperação](docs/compatibilidade.md#seleção-de-projetos-e-banco-v2)

1. No Orca, abra **Plugins → Buscar plugins** e instale **Legion**, de **elourenco**. Confira os acessos solicitados pelo worker local. Também é possível [instalar por pasta ou URL Git](docs/plugin.md#instalação).
2. O setup confere sozinho projetos, grupos, equipes e bots, em quatro etapas: **Orquestrador → Projetos → Equipe → Resumo**. Ele começa pelo bot: escolha um ou crie um novo. Com um único projeto, segue do bot direto para a Equipe. Sem projetos, mostra como adicionar um no Orca. Sem bot livre, explica por que cada bot ficou de fora e oferece o pedido de criação. Um bot que já tem identidade própria pode ser assumido depois de confirmar os arquivos que vão para o backup.
3. Em **Equipe**, monte a equipe (reutilizada se já existir com os mesmos projetos, ou a padrão de 8 perfis): escolha quais especialistas participam e toque em um papel para editar modelo, esforço, skills e integrações. No Resumo, confira o bot, os projetos e a equipe. As [sugestões de skills e MCPs](docs/perfis.md#sugestões-de-skills-por-projeto) são opcionais e não alteram equipes salvas.
4. Com o bot ocioso, escolha **Configurar tudo**. O Legion salva a equipe, vincula o bot, faz backup, instala a identidade e a skill e confere projetos e provedores. Ao terminar, **Começar** fecha o setup e abre o Fluxo. Para conflitos e recuperação, use a [prévia e o instalador offline](docs/instalacao-dominio.md).
5. Em **Equipe → Diagnóstico**, valide os projetos e os provedores. Para exibir documentos no chat, configure a [integração MCP do orquestrador](docs/mcp-app.md#ativar-no-bot).

Os especialistas rodam como workers nativos do Orca, com a conta que o Orca já usa para cada agente: Claude, Codex, Antigravity, Grok, OpenCode ou qualquer outro que o Orca saiba iniciar. O Legion não pede chave de API. O painel e os cartões do chat seguem o idioma do Orca, nos mesmos 11 idiomas. [Provedores](docs/provedores.md) · [Política de MCPs](docs/politica-mcp.md)

## Primeira demanda

Digite **Ajuda Legion** no chat do bot para listar os formatos de pedido. Para registrar uma demanda, use o **Home Chat do responsável**, uma **aba paralela local** do bot ou **Fluxo → + Nova entrega**. O pedido do chat fica vinculado à conversa de origem. O painel inicia a entrega no Home e reutiliza o mesmo registro. O formulário permite escolher o projeto e conferir a rota antes de enviar.

No chat, comece com **Consulta:**, **Plano:** ou **Entrega:** e indique os projetos e critérios de aceite. Use **status** para consultar o andamento. Esses formatos são mensagens de texto. Os comandos de painel aparecem na paleta do Orca.

> Planeje uma busca de convidados por nome no aplicativo e na API. Ignore diferenças de acentuação e preserve o filtro de presença ao limpar a busca. Inclua testes para nomes repetidos e aguarde minha aprovação.

Uma consulta pode terminar na conversa. Um pedido de planejamento termina com os documentos para revisão. Para implementar, peça uma entrega e confira a decisão correspondente em **Fluxo**.

**Para experimentar sem iniciar agentes**, abra **+ Nova entrega** e descreva o pedido em **O que precisa?**. A prévia mostra a rota, quem vai trabalhar e as etapas que podem ocorrer em paralelo, antes de **Enviar ao chat do bot**. Em **Equipe → Rotas**, também é possível simular uma falha.

## Acompanhamento no painel

| Área | O que você pode fazer |
| --- | --- |
| **Fluxo** | Seguir o bot aberto na lateral do Orca; sem bot, a tela **Nenhum bot selecionado** leva às equipes. Pedir uma entrega pelo convite no topo e ver as abertas em **Precisa de você**, **Em andamento** e **Na fila**, seguidas das **Concluídas hoje**. Em **Histórico**, filtrar as encerradas por período, resultado ou `#item`. Abra uma entrega para ver tentativas, tempo, sessões, o grafo, a atividade e as evidências. |
| **Equipe** | Escolher a equipe na lista e configurar o orquestrador, os sete especialistas de referência e perfis adicionais. Gerenciar rotas, acessos, biblioteca de skills e integrações. |
| **Configuração** | Ajustar sessões simultâneas, limites, notificações, memória revisada e retomada. Conferir integridade, exportar e restaurar configurações. |

O limite de **1 a 10 sessões por equipe** vale para o conjunto das entregas. O padrão é 3. O limite do computador, a rota e os recursos compartilhados também restringem o paralelismo. Em uma execução, o painel distingue consumo parcial, zero medido e dados indisponíveis.

![Etapas de planejamento, implementação, QA e revisão de uma entrega](docs/assets/fluxo.svg)

[Ampliar diagrama](docs/assets/fluxo.svg) · [Versão HTML offline](docs/fluxo.html) · [Rotas e dependências](docs/rotas.md)

## Requisitos e provas

- A especificação numera requisitos (**R1**) e critérios (**R1.1**). Cada critério ganha um **escudo**: ele enche até a metade com o código pronto e se completa quando o QA o comprova.
- Se restar uma dúvida que muda o resultado, ela aparece no topo da especificação, com botões. A resposta vira um critério em uma nova versão, e só então a aprovação é liberada.
- Na revisão, **Requisitos** agrupa os arquivos pelo critério que atendem e separa os que ficaram **Sem requisito**, segundo o que o Developer informou.
- Uma especificação sem números continua funcionando como antes, sem escudos.

## Documentos e decisões

- No cartão do chat, clique em **Visualizar** para abrir a especificação ou o plano na lateral. **Fluxo → entrega → Documentos** abre os dois em uma aba central.
- Selecione um trecho e escolha **Comentar no chat**. Reúna comentários nos dois documentos antes de solicitar a revisão. Compare as palavras alteradas e resolva ou reabra cada comentário individualmente.
- A resposta à pergunta no chat registra a intenção. Para autorizar a implementação, confira a versão em **Fluxo → Revisar e aprovar**. Comentários abertos exigem resolução ou dispensa explícita. Mudanças de escopo exigem nova decisão.
- O painel avisa o orquestrador após registrar uma ação em uma entrega aberta. Se o aviso ficar incerto, confira a conversa e use **Avisar o Legion** na mesma versão para consultar o recibo.

## Revisão e publicação

1. Ao aprovar o plano, o Legion sugere uma branch nova por projeto e já a prepara. Use **Mudar** no mesmo diálogo para escolher outra base ou uma branch existente.
2. Os especialistas de escrita alteram os arquivos direto na worktree da entrega. Confira as mudanças na revisão e no QA antes de aprovar a publicação.
3. QA e revisão de código avaliam a mesma revisão congelada, sem ver o parecer um do outro nem o relato do Developer. Se um deles vetar, você corrige, contesta ou dispensa o achado com justificativa. Em **Revisar diff final**, examine os arquivos, marque os vistos e comente por linha. Se pedir ajustes, uma nova rodada preserva o histórico.
4. Use **Publicar** para criar os commits, enviar a branch e abrir os PRs de uma vez, com tudo à vista antes. Na aba de revisão, **Aprovar e publicar** faz o mesmo com o que foi sugerido. Se preferir autorizar cada parte, escolha **Passo a passo**. Revise o título e o Markdown de cada repositório alternando entre **Editar** e **Visualizar**.

A publicação usa Git e funciona com qualquer provedor. No GitHub.com, com a CLI `gh` autenticada, o Legion também cria o PR. Em GitLab, Azure DevOps, Bitbucket, Gitea e outros, ele envia a branch e abre a página de criação já preenchida. Em falha parcial, confira os recibos e retome apenas as pendências.

Com os PRs criados, a entrega continua no Fluxo até o merge. O merge é detectado pelo próprio Git, inclusive com squash. No GitHub, o Legion também lê comentários abertos, verificações e conflitos, e avisa quando é a sua vez. **Corrigir** leva os pedidos e as falhas de volta ao Developer, e a nova versão passa de novo por QA, revisão e sua aprovação antes de atualizar o mesmo PR. O Legion não responde comentários, não faz merge nem deploy. Para encerrar antes, use **Concluir sem esperar o merge**. [Limites e recuperação](docs/plugin.md#limites-e-recuperação)

## Guias

| Guia | Conteúdo |
| --- | --- |
| [Plugin no Orca](docs/plugin.md) | Instalação, navegação, permissões e recuperação. |
| [Equipe e perfis](docs/equipe.md) | Orquestrador, subagentes, skills e migração. |
| [Orquestração de entregas](docs/orquestracao.md) | Estratégias, aprovação, recuperação e aceite. |
| [Guia técnico de subagentes](docs/subagentes.md) | Contratos e operação do modo por domínio. |
| [Instalação offline](docs/instalacao.md) | Ativação por pacote e utilitários históricos. |
| [Publicação](docs/publicacao.md) | Validação local, CI, distribuição e notas de versão. |
| [Benchmark](docs/benchmark.md) | Comparação controlada entre o Legion e um agente enxuto, com aceite oculto. |

[Referência offline do pacote histórico](Referencia.html) · [Licença MIT](LICENSE) · [Créditos das skills](skills/NOTICE.md)
