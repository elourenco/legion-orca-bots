# Revisão: custo, desempenho, eficiência e acabamento

[Legion](../../README.md) · [Ciclo guiado pela especificação](ciclo-spec-driven.md)

Revisão do projeto e da branch `elourenco/fluxo-inteligente`. Cada número abaixo foi medido no código desta branch. O que depende de uma entrega real está marcado como **a provar**: até aqui só uma consulta real passou pelo Legion.

## Resumo

- **O maior custo não está nos modelos, está no desenho da rota.** Uma mudança simples abre 5 sessões de especialista, 3 delas do Developer, e o orquestrador faz pelo menos 13 chamadas ao coordenador.
- **O consumo é invisível.** Os especialistas atuais não informam tokens, então o painel, o limite de consumo e o benchmark trabalham sem esse dado.
- **A pessoa para 7 vezes antes do merge.** Três paradas seguidas (commit, push e PR) não têm trabalho de agente entre elas.
- **O Legion só publica em GitHub.com.** O Orca já guarda o vínculo de revisão de cinco provedores, e o Legion não usa esse dado.
- **O visual é coerente, mas sem escala.** São 22 tamanhos de fonte, 22 pesos e 19 raios. O contraste e o movimento reduzido estão corretos.

## 1. Custo por entrega

Sessões abertas por tipo de pedido, na configuração padrão:

| Pedido | Etapas | Sessões de especialista | Developer | QA | Reviewer |
|---|---|---|---|---|---|
| Consulta | 1 | 0 | 0 | 0 | 0 |
| Plano | 1 | 1 | 0 | 0 | 0 |
| Entrega simples, 1 projeto | 8 | 5 | 3 | 1 | 1 |
| Entrega média, 1 projeto | 8 | 6 | 3 | 1 | 1 |
| Entrega crítica, 1 projeto | 11 | 8 | 3 | 2 | 2 |
| Entrega complexa, 3 projetos | 22 | 20 | 10 | 6 | 3 |

Cada sessão começa do zero: recebe de 4 mil a 9 mil tokens de instruções (estimativa pelo tamanho do texto) e relê o código.

### C1. Três sessões do Developer para uma mudança

`implementar`, `impacto-docs` e `fixar-revisao` são três sessões. Sem etapa de documentação, as duas últimas só respondem "a documentação muda?" e justificam a dispensa. O congelamento em si já é feito pelo Legion, em código.

**Proposta:** quando a rota não tem `documentar`, a pergunta sobre documentação entra no relatório de `implementar`, e o congelamento vira uma etapa do próprio Legion, sem agente.
**Ganho:** 2 sessões a menos por projeto. São cerca de 18 mil tokens só de instruções, mais a releitura do código, 4 chamadas do orquestrador e alguns minutos de espera.

### C2. O orquestrador decide o que o código já sabe

Hoje o modelo do orquestrador chama `start` e `observe` para cada etapa. Numa entrega simples são pelo menos 13 chamadas, cada uma com a conversa inteira e cerca de 9 mil tokens de skill no contexto. Depois do parecer gravado pelo próprio verificador, `observe` deixou de precisar de julgamento.

**Proposta em dois níveis:**
1. Uma operação `continue`: observa tudo o que terminou e inicia tudo o que está pronto, em uma chamada por despertar. Com C1, a entrega simples cai para 3 ou 4 chamadas.
2. **A provar:** o próprio plugin despachar, sem acordar o orquestrador. Depende de o Orca aceitar o início de um worker pela Run do bot fora do turno dele.

### C3. Consumo sem medição

O resultado dos workers nativos não traz `usage`. Consequências: **Tokens** aparece vazio, o limite de consumo da equipe nunca dispara e o benchmark não compara custo. O consumo do orquestrador também não é medido.

**Proposta:** ler o consumo da sessão no Orca, se ele expuser esse dado. **Verificado em 24/12/2026:** nenhum comando do Orca informa tokens (`agent show`, `agent read`, `worker-list`, `worker-show`). Enquanto isso, mostrar o que já é conhecido: sessões abertas, tempo de trabalho e tamanho das instruções.

### C4. Dois verificadores para qualquer tamanho de mudança

Um ajuste de texto passa por QA e Reviewer, em duas sessões.

**Proposta:** no nível simples, um verificador independente. Dois a partir do nível médio, ou quando o risco recalculado pelo código subir. Mantém quem faz separado de quem avalia.

### C5. Instruções que ainda sobram

- **Developer (cerca de 8,9 mil tokens):** carrega `legion-pull-request` (5,2 KB), que não usa em entregas gerenciadas, e três skills de interface (5,3 KB) em qualquer projeto.
- **Todos os perfis:** `legion-communication` (4,1 KB) trata de formato de chat e marcos de grupo. O especialista só precisa de um parágrafo sobre como escrever o resumo.
- **Orquestrador:** `SKILL.md` (11 KB) e `subagentes.md` (21,5 KB) em prosa densa. Várias frases repetem o que o coordenador já recusa em código.

**Proposta:** filtrar skills pela pilha do projeto, que o Legion já detecta. Dividir a skill do orquestrador por fase. Apagar da prosa cada regra que o código já garante.

### C6. Modelo por papel

Os perfis padrão usam o modelo mais caro no orquestrador, que segue um procedimento. **Proposta:** sugerir no setup um modelo intermediário para o orquestrador e para etapas mecânicas, e o mais forte para planejar e revisar. Só vale decidir com o consumo medido (C3) e o benchmark.

## 2. Agnóstico: o que está preso ao GitHub

| Ponto | Hoje | Caminho pelo Orca ou sem provedor |
|---|---|---|
| Criar a revisão | `gh pr create`, só GitHub.com. Outro remoto falha em "requer um remote GitHub" | Interface de provedor com três operações: criar, ler e vincular. GitHub vira um adaptador. Sem adaptador, o Legion faz o push e a pessoa cria a revisão no Orca ou no site |
| Reconhecer a revisão | Recibo próprio do `gh` | O Orca guarda por worktree `linkedPR`, `linkedGitLabMR`, `linkedAzureDevOpsPR`, `linkedBitbucketPR` e `linkedGiteaPR`. O Legion lê o vínculo, seja quem for que o criou |
| Acompanhar até o merge | GraphQL do GitHub pelo `gh`, a cada minuto | Núcleo por Git, igual para todos: a branch entrou na base ou sumiu do remoto. Comentários e verificações vêm do adaptador, quando existir |
| Verificações | Leitura do GitHub | O resultado dos testes rodados pelo Legion como fonte principal. A barra de Checks do Orca a um toque, para qualquer provedor |
| Origem do pedido | Campo livre, e campos de GitHub no perfil (`github_toolsets`, `github_leitura`) | `reference add` aceita qualquer URL de revisão ou chamado. `worktree set` vincula Linear e GitLab |
| Modelo do PR | `.github/` e `docs/` | Procurar também os modelos de merge request do GitLab e do Azure |
| Agentes | Qualquer agente que o Orca inicia | Já é agnóstico |

O `watch-pr` e os eventos do Orca existem, mas hoje são do GitHub e acordam um bot a cada evento, o que custa tokens. O núcleo por Git não custa nada.

## 3. Desempenho e eficiência

### P1. O diff mora dentro do registro da entrega

Cada rodada de revisão guarda outra cópia. O registro inteiro é relido, regravado e enviado ao painel a cada mudança.

| Diff em revisão | Registro | Ler | Gravar | Preparar para o painel |
|---|---|---|---|---|
| 0 | 8 KB | 0,06 ms | 0,17 ms | 0,17 ms |
| 200 KB | 413 KB | 2 ms | 5 ms | 4 ms |
| 768 KB | 1,6 MB | 7 ms | 18 ms | 13 ms |
| 3 MB | 6,1 MB | 30 ms | 73 ms | 51 ms |

Acima de 240 KB a resposta vai ao painel em pedaços de 64 KB: um registro de 1,6 MB são 24 idas e vindas a cada **Visto**.

**Proposta:** guardar os diffs em tabela própria, por hash, como já acontece com os documentos. O painel pede o diff só na tela de revisão.

### P2. O painel carrega tudo ao abrir

São 51 módulos (762 KB) e 15 folhas de estilo (258 KB), incluindo setup, editor de perfis e editor de rotas. **Proposta:** importar por aba, sob demanda. Continua sem etapa de build. **Medido depois:** o painel faz a primeira consulta em cerca de 55 ms com todos os módulos. Não vale a mudança.

### P3. Consultas que não param

O leitor da especificação consulta os critérios a cada 4 segundos, mesmo com a entrega concluída. **Proposta:** parar quando a entrega termina e reagir só ao aviso de mudança.

### P4. Testes

A suíte de unidade leva 7 segundos. O teste de interface passa de 110 segundos em um arquivo só. **Proposta:** dividir por situação, como o do setup, para rodar em paralelo.

## 4. Paradas da pessoa

Numa entrega simples, antes do merge:

1. Responder a dúvida, se houver.
2. Aprovar o plano.
3. Escolher branches e worktrees.
4. Revisar o código, arquivo por arquivo.
5. Autorizar os commits.
6. Autorizar o push.
7. Autorizar os PRs.

**Propostas:**
- **Publicar em um passo:** commits, push e PR em uma autorização, com o resumo dos três à vista. O passo a passo continua disponível.
- **Branch padrão junto com o plano:** branch nova a partir da base do projeto. A tela de escolha aparece só quando há mais de uma opção razoável.
- **Poucos arquivos em uma rolagem:** até três arquivos, mostrar os diffs em sequência, com um **Visto** só no fim.

Com isso, as 7 paradas caem para 3: aprovar o plano, revisar o código e fazer o merge.

## 5. Acabamento visual

O que está bom: contraste do texto secundário entre 5,2 e 8,2 (o mínimo é 4,5), movimento reduzido tratado em todas as folhas e só 18 classes sem uso em 741.

| Medida | Valores distintos | Sugestão |
|---|---|---|
| Tamanho de fonte | 22, de 7,5 a 24 px | 6 tamanhos |
| Peso de fonte | 22, de 400 a 720 | 4 pesos |
| Raio de borda | 19 | 4 raios |
| Duração de animação | cerca de 80 | 3 durações |
| Cores fora das variáveis | 75 | variáveis do tema |

- **Texto pequeno demais:** 9 pontos usam de 7,5 a 10,5 px, como siglas e legendas do diagrama de rotas.
- **Capturas do catálogo:** as seis telas e a capa são de 21/12, anteriores a esta branch. Quem visita o catálogo vê a interface antiga.
- **Escala única:** definir as variáveis em `legion.css` e migrar folha por folha, começando pelas telas mais vistas: lista, entrega e revisão.

## 6. Código legado

- **Transporte antigo dos especialistas:** nenhuma tentativa nova usa `contextOnly`. Ficaram vivos só para entregas antigas a proposta de edições, a caixa de mensagens, `edit-review.mjs`, `launch-apply.py` e parte de `recovery.mjs`.
- **Quadro antigo do Fluxo:** a seção `#legacy` fica oculta, mas `flow.mjs` e a sincronização em `panel.mjs` continuam carregando.
- **Módulos grandes:** `deliveries.mjs` tem 1.418 linhas com lista, entrega, formulário e diálogos.

**Proposta:** confirmar que não há entrega antiga aberta e remover o transporte e o quadro antigos. Dividir `deliveries.mjs` quando a próxima mudança tocar nele.

## 7. A branch

- **Tamanho:** 16 commits à frente da `main`, 115 arquivos, 7.170 linhas a mais e 2.279 a menos.
- **Só existe neste computador:** sem push. O Orca também carrega o plugin desta pasta.
- **Versão:** o manifesto continua em 1.0.13.

**Proposta:** enviar a branch como PR em rascunho para ter cópia e revisão. Preparar a versão só depois do teste real.

## Ordem sugerida

| # | Melhoria | Benefício | Esforço |
|---|---|---|---|
| 1 | Publicar em um passo e branch padrão | 4 paradas a menos | Baixo |
| 2 | Unir as sessões do Developer (C1) | 2 sessões a menos por projeto | Médio |
| 3 | Operação `continue` (C2) | Cerca de 10 chamadas a menos do orquestrador | Médio |
| 4 | Testes rodados pelo Legion e conferência dos arquivos | Prova real em cada critério | Médio |
| 5 | Provedor agnóstico: interface e caminho sem adaptador | Funciona em GitLab, Azure, Bitbucket e Gitea | Médio |
| 6 | Capturas do catálogo e textos pequenos | Primeira impressão e leitura | Baixo |
| 7 | Diffs fora do registro (P1) | Revisões grandes sem atraso | Médio |
| 8 | Escala visual única | Coerência e manutenção | Médio, em partes |
| 9 | Medir consumo (C3) | Decidir modelo e rota com dados | A provar |
| 10 | Remover o legado | Menos código e menos risco | Médio |

## O que não fazer

- Não trocar o acompanhamento por Git por um bot acordado a cada evento: custa tokens e continua preso a um provedor.
- Não reduzir verificadores sem o risco recalculado pelo código.
- Não adicionar etapa de build só para diminuir arquivos: o carregamento sob demanda resolve sem isso.

## Situação em 24/12/2026

Os dez itens da ordem sugerida foram aplicados, um commit por item.

- **Consumo (9):** o Orca não informa tokens. O Resumo mostra sessões, tempo de trabalho e tamanho das instruções. O cartão de tokens volta quando um agente informar o dado.
- **Legado (10):** uma etapa aberta até a v1.0.4 falha com o motivo e pode ser repetida. A divisão de `deliveries.mjs` ficou de fora.
- **Em aberto:** um verificador no nível simples (C4), instruções que sobram (C5), modelo por papel (C6) e a divisão do teste de interface (P4).
- **Falta provar:** uma entrega real de ponta a ponta com esta branch.
