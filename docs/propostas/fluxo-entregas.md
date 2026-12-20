# Proposta · Nova entrega, comandos no chat e entregas em paralelo

Proposta para discussão. **Implementado:** item 1, partes 1, 3 e 5 (cartão "Equipe pronta", compositor curto com prévia ao vivo e exemplos), em `plugin/deliveries.mjs` e `plugin/compose.css`. O restante ainda é proposta. O protótipo animado está em [fluxo-paralelo.html](fluxo-paralelo.html): abra no navegador, ou use `?theme=dark|light`, `?step=0..9` e `?width=320..410`. As capturas estão em [capturas/](capturas/). O GIF [fluxo-paralelo.gif](capturas/fluxo-paralelo.gif) mostra um ciclo completo.

Legenda: **Hoje** cabe no plugin sem mudar o Orca. **Orca** depende de suporte do Orca.

## 1. Nova entrega e "já posso usar a equipe"

**O que existe.** Depois da ativação, o Fluxo mostra o quadro estático "Inicie no chat do Legion", contadores zerados, três abas e o vazio "Aguardando uma nova demanda". "+ Nova entrega" abre um formulário longo (`createView` em `deliveries.mjs`) com quinze campos e onze caixas de seleção; o botão principal diz "Simular estratégia". Só depois aparece "Planejar e avisar o Legion".

**O que muda na tela.**

1. **Cartão "Equipe pronta" no lugar de "Falta 1 passo".** Aparece logo após a ativação, com três marcas que se acendem em sequência: *Orquestrador ativo* → *Chat do bot aberto* → *Primeiro pedido recebido*. Ele mostra os avatares dos especialistas e "até N sessões ao mesmo tempo". Some quando a primeira entrega aparece.
   - Dados: `domain.botId`, o evento `focus` do worker (já postado por `registerStatus` em `status.mjs`), `domain.profiles`, `executionCapacity()`. **Hoje.**
2. **Teste de uma consulta.** Um botão "Testar com uma consulta" envia ao Home do bot um pedido só de leitura, como "Resuma o README do projeto". As marcas do cartão acompanham o caminho: aviso aceito → item criado → resposta. Isso confirma o circuito inteiro sem escrever nada.
   - Dados: o mesmo `notifyLead` / `agent send` que "Avisar o Legion" já usa (`platform.mjs`), o recibo `noticeStatus` e o `jobForItem` criado pelo `intake`. **Hoje.**
3. **Compositor curto em "+ Nova entrega".** O formulário vira um passo só:
   - campo "O que precisa?";
   - chips **Consulta · Plano · Entrega** (`demand.stage`);
   - chips de projeto, já marcados quando houver um só;
   - chips **@especialista** para pareceres adicionais (`demand.specialists`).

   A prévia aparece enquanto se digita, usando o `request('plan')` que já existe. Ela desenha a mesma miniatura de ondas do item 3 (rota, especialistas, "até N simultâneos · limite por computador"). Rota, indicadores de risco, restrições e referências ficam em "Mais opções". O botão principal fica **Enviar ao chat do bot**, e "Apenas salvar na fila" passa a ser secundário. **Hoje.**
4. **Mostrar o comando equivalente.** Abaixo da prévia: "No chat: `/entrega Paginação na lista de pedidos @qa`". Assim a pessoa aprende o atalho do item 2. **Hoje** (texto); o comando reconhecido depende do item 2.
5. **Tela vazia que ensina.** Sem nenhuma entrega na história, esconda contadores e abas. Mostre três exemplos clicáveis ("Consulta: …", "Plano: …", "Entrega: …") que abrem o compositor preenchido. **Hoje.**

## 2. Comandos `/` e `@` no chat do bot

**O que o Orca oferece hoje** (lido no manifesto, em `status.mjs`, em `orca agent-context --json`, no `orca bot --help` e no pacote do app):

| Recurso | Onde atua | Serve para `/entrega` no chat? |
|---|---|---|
| `contributes.commands` (`flow`, `new`, `decisions`, `status`) + `orca.commands.register` | paleta de comandos do Orca | Não: são comandos da paleta, não do campo de mensagem do chat |
| `contributes.events`: `workspace.changed`; componentes também têm `agent.status.changed` | foco e estado de terminais | Não: não há evento de mensagem de chat |
| `contributes.hooks` + `orca.hooks.on('terminal.send')` | texto enviado a um terminal de agente | Não: entrada digitada pela pessoa passa por fora (`inputSource` ≠ `programmatic`), e é terminal, não chat de bot |
| `orca bot tools add` (servidor MCP `legion_execution`, `legion_documents`) | ferramentas do bot + cartão MCP App | Sim, para **mostrar** o resultado no chat |
| Diretiva `::orca-visual` (`painel.py`) | visual inline na resposta do bot | Sim, para **mostrar** |
| `agent send` / `notifyLead` | painel → chat | Sim, para o painel **escrever** no chat |
| `coordinator.mjs intake` com `demand.stage` e `demand.specialists` | bot → Legion | Sim: é o ponto de entrada certo |

**Viável hoje: o orquestrador interpreta os atalhos.** É o próprio modelo que lê a mensagem, então a convenção vive em `bots/orchestrator/SOUL.md` e `skills/legion-orchestrator/SKILL.md`:

- `/consulta`, `/plano`, `/entrega <objetivo>` → `intake` com `stage` igual a `consulta`, `plano` ou `entrega`. O texto vira `title`.
- `@qa`, `@reviewer`, `@designer`, `@writer`, `@pesquisa` → `demand.specialists` (pareceres adicionais, já validados em `strategy()` contra os perfis ativos).
- `/status [#n]` → `coordinator … queue` ou `card`, depois o cartão `legion_execution`.
- `/decisoes` → lista as decisões abertas, cada uma com o link que abre o Fluxo naquela decisão (`openDecision`).
- `/pausar #n`, `/retomar #n`, `/cancelar #n` → registram só a **intenção** e abrem o painel na confirmação. É o mesmo modelo de `decision-intent`: a transcrição não prova autoria, então mudança de estado continua confirmada no Fluxo.

**Reflexo no painel (Hoje).** Guarde o atalho usado em `job.intake.command`, por exemplo `/entrega @qa`. O cartão ganha a etiqueta "pelo chat · /entrega @qa", visível no protótipo. A chegada é animada (entra no topo com um brilho). Para não esperar o heartbeat de 5 s, o worker pode postar `orca.panels.post('delivery', {domainId, jobId})` quando o `intake` cria a execução, igual ao `focus`.

**Verificar.** Se o agente do bot for Claude Code ou Codex, skills chamadas `entrega`, `consulta` e `plano` podem já aparecer como comandos `/` nativos do agente. Falta confirmar se o chat de bot do Orca repassa esse menu.

**Depende do Orca.**

- `contributes.chatCommands`: nome, descrição e argumentos, com autocomplete ao digitar `/` no chat de bot e entrega ao worker ou ao bot como mensagem estruturada (não texto livre).
- Provedor de menções `@`: o plugin lista os especialistas da equipe em foco.
- Evento `chat.message` (ou `bot.item.created`) para o worker reagir sem depender do modelo.
- Rascunho no campo de mensagem (`bot chats open --draft`) para o compositor do painel preencher a mensagem sem enviá-la.

## 3. Várias entregas em paralelo no Fluxo do bot

Ver o protótipo e as capturas. A tela usa só dados que o plugin já guarda.

| Elemento | O que mostra | De onde vem |
|---|---|---|
| Contadores | Decisões, Em execução, Bloqueios; destacam e "saltam" quando mudam | `counts()` (`status.mjs`), já na resposta de `deliveries` |
| Linha "agora" | último acontecimento, em uma frase (`aria-live`) | `job.events.at(-1)` das entregas, o mesmo que alimenta as notificações em `tick()` |
| Sessões do computador | uma vaga por sessão; quem ocupa (papel + entrega); "Livre"; "no limite" quando há etapa esperando | tabela `claims` via `store.sessionUsage()`, `store.hostLimit()`, `executionCapacity()` (fatores computador, equipe, nível, rota). Sessões de outras equipes aparecem como "outra equipe" |
| Grupos | **Precisa de você** (decisão primeiro, depois bloqueio) · **Em andamento** · **Na fila** | `job.state`; mesma ordenação de `queueView` |
| Cartão | estado, título, `#item`, tempo decorrido, rota e projetos, etiqueta do chat | `jobSummary()` (`observability.mjs`) + `job.item.number`, `createdAt` |
| Ondas | uma coluna por grupo de `job.waves`; etapas da mesma coluna rodam em paralelo; conectores correm quando a próxima onda roda | `job.waves` + `steps[].profileId/type/state`. **Falta:** incluir `waves` em `jobSummary` (hoje só no detalhe) |
| Estado da etapa | rodando (anel girando), aguarda sessão (borda azul tracejada pulsando), decisão (âmbar com farol), bloqueada (listras), concluída (✓) | `step.state`; `ready` com vagas esgotadas = "aguarda sessão" |
| Frase do cartão + ação | "Researcher + Product Designer em paralelo", "Reviewer aguarda sessão", "Revisar plano", "Ver bloqueio" | etapas `running`/`ready`, `decisions[0]`, `gate`; o motivo do bloqueio vem de `attention` ou do último evento |
| Barra de progresso | etapas concluídas sobre aplicáveis | `progress` de `jobSummary` |

**Animação.** As alterações chegam pelo `patchView` com chaves estáveis por entrega e etapa. As transições vêm do CSS em `data-state`. A troca de grupo usa FLIP. Entradas e saídas têm animação própria. Com `prefers-reduced-motion: reduce`, tudo vira troca instantânea (captura `fluxo-paralelo-410-claro-reduzido.png`). O protótipo tem "Pausar" porque se atualiza sozinho; no painel real, as mudanças vêm de dados reais e não precisam desse botão.

**Viabilidade.** **Hoje**, todo o item 3. As mudanças ficam em `jobSummary` (+`waves`, +`item.number`), no handler `deliveries` (+`sessions: {used, byTeam, limit}`) e numa visão nova no lugar de `queueView`. `execution-graph.mjs` continua sendo o detalhe de uma entrega.

## Arquivos

- [fluxo-paralelo.html](fluxo-paralelo.html): protótipo (dados fictícios, 10 cenas em ciclo).
- `capturas/fluxo-paralelo-escuro-cena0.png`: sessões esgotadas, consulta na fila, revisão bloqueada.
- `capturas/fluxo-paralelo-claro-cena3.png`: Reviewer assume a sessão que ficou livre.
- `capturas/fluxo-paralelo-escuro-cena6.png` e `…-claro-cena8.png`: duas decisões no topo; nova entrega chegando por `/entrega @qa`.
- `capturas/fluxo-paralelo-320-escuro-cena8.png`: largura mínima do painel.
- `capturas/fluxo-paralelo-410-claro-reduzido.png`: movimento reduzido.
- `capturas/fluxo-paralelo.gif`: ciclo animado, tema escuro.
