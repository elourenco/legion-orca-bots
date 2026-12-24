# Proposta · Ciclo completo guiado por especificação

Proposta para discussão. Nada daqui está implementado. Verificado com o Orca 1.4.321 em 23/12/2026.

Legenda: **Pronto** usa um recurso confirmado no Orca. **Provar** depende de um teste curto antes de prometer. **Orca** depende de mudança no Orca.

## A ideia em uma frase

A especificação deixa de ser um documento que se aprova e esquece. Ela vira o contrato que o código, os testes, a revisão e o PR precisam comprovar, requisito por requisito.

## O que existe hoje

| Fase | O que o Legion já faz | O que falta |
|---|---|---|
| Pedido | Chat, radar de conversas e formulário | Pedido vindo de uma issue ou de um chamado |
| Especificação | Versões imutáveis, comentários por trecho, lote de revisão | Requisitos com identificador e arquivo no repositório |
| Plano | Rota, ondas, ajuste aprovado, ordem entre projetos | Tarefa ligada ao requisito que atende |
| Aprovação | Vinculada à versão exata dos documentos | Perguntas em aberto resolvidas antes de aprovar |
| Código | Worktree por projeto e projetos em paralelo | Limite de caminhos imposto, e não só pedido no briefing |
| Prova | Pareceres de QA e Reviewer na mesma revisão | Resultado por critério de aceite |
| Revisão | Diff próprio, comentário por linha, sugestão, "visto" | Diff agrupado pelo requisito que o motivou |
| PR | Commit, push e PR com autorização separada | Descrição com a cobertura dos requisitos |
| Depois do PR | Nada: a entrega termina quando o PR é criado | CI, comentários, conflito, merge e deploy |
| Aprendizado | Memória aprovada por perfil e benchmark por script | Spec viva e avaliação da equipe |

## O que uma amostra real mostrou

Medição local em sete projetos de um mesmo time, com 184 especificações e 219 planos em Markdown:

- cerca de 1% das especificações identifica requisitos e 8% têm uma seção de aceite;
- a mediana de um plano é de 855 linhas, contra 201 de uma especificação;
- os planos somam 8.832 tarefas em aberto e 247 marcadas.

A contagem usa expressões regulares e serve como ordem de grandeza. Ela indica dois problemas: não há como cobrar um requisito sem nome, e um plano que depende de alguém marcar caixas fica desatualizado.

## Princípios

1. **Pequena por padrão.** Consulta não tem spec. Um ajuste usa uma spec curta no próprio cartão. Só mudança grande ganha documento completo. A crítica mais comum ao método é o excesso de texto para revisar.
2. **O estado vem da execução.** Ninguém marca caixas. O Legion sabe qual etapa terminou, em qual revisão e com qual prova.
3. **O repositório manda no formato.** Se o projeto já usa Spec Kit, OpenSpec ou uma pasta própria, o Legion segue essa convenção.
4. **Spec muda durante o trabalho.** Uma descoberta no código volta como proposta de alteração, com nova aprovação da parte afetada.
5. **O Orca é a casa.** Abrir arquivo, navegar, avisar, revisar e acompanhar usam as telas do Orca. O Legion só desenha o que o Orca não tem.

## O formato

Um arquivo por mudança, na branch da entrega, com o sufixo `.spec.md`:

```markdown
---
legion: 7f3c
estado: aprovada
versao: 2
---
# Cidade no cadastro de parceiros

## Problema
Parceiros sem cidade não aparecem na busca por região.

## Requisitos

### R1 · A cidade é obrigatória no cadastro
- R1.1 Dado um cadastro sem cidade, quando a pessoa salva, então o campo mostra o erro e nada é gravado.
- R1.2 Dado um parceiro antigo sem cidade, quando ele é aberto, então a edição continua possível.

## Fora do escopo
- Corrigir cadastros antigos em lote.

## Perguntas
- [ ] P1 A cidade vem de uma lista ou é texto livre?
```

O plano liga cada tarefa a um requisito (`T3 → R1.1`). O cabeçalho liga o arquivo à entrega. Os identificadores nunca são reutilizados.

**Onde fica cada versão.** Antes da aprovação, o rascunho fica no Legion. Depois da aprovação e da confirmação das branches, o arquivo entra na worktree e segue no mesmo PR do código. Em uma entrega com vários projetos, a spec fica no projeto principal e os outros PRs apontam para ela.

## Telas

### 1. Jornada da entrega (painel lateral)
Substitui a lista de etapas técnicas por sete fases: Pedido, Spec, Plano, Código, Prova, Revisão e PR. A cena do elmo continua. Abaixo dela, uma linha resume o contrato: "5 requisitos · 3 comprovados · 1 pergunta".

### 2. Editor da especificação (aba do Orca)
Abre ao clicar em qualquer `.spec.md`. Requisitos viram cartões com critérios, estado e comentários. As perguntas ficam no topo, com respostas de um toque. O botão **Source** do Orca mostra o Markdown puro.

### 3. Cobertura
Uma linha por critério: tarefa, teste, evidência e parecer. Mostra o que falta provar e também a prova que ficou velha porque o código mudou depois.

### 4. Revisão guiada pela spec
Os arquivos aparecem agrupados pelo requisito que atendem. O grupo **Sem requisito** revela mudança fora do escopo. O diff, os comentários e as sugestões atuais continuam iguais.

### 5. Depois do PR
Checks, comentários e conflitos do PR na mesma entrega. **Corrigir** abre uma rodada com o achado e o requisito ligado a ele. A entrega só termina no merge.

### 6. Regras do projeto
A "constituição": poucas regras que toda spec respeita, lidas de `AGENTS.md`, `CONTRIBUTING.md` ou `.specify/memory/constitution.md`. A tela mostra a origem de cada regra e não cria mais um arquivo.

### 7. Qualidade da equipe
Por perfil e modelo: aprovação na primeira tentativa, correções, vetos, tempo e tokens. Compara antes e depois de trocar um modelo ou uma instrução.

## Uso do Orca nativo

| Momento | Recurso do Orca | Como usar | Situação |
|---|---|---|---|
| Spec | `contributes.customEditors` com `.spec.md` | Editor do Legion como aba. Um sufixo longo abre por padrão | Manifesto validado. **Provar** a abertura por padrão |
| Spec | `contributes.newFiles` com modelo | "Nova especificação" no menu **+** | **Pronto** |
| Spec | Editor rico de Markdown e notas de revisão | Alternativa para quem prefere texto | **Pronto**, mas o plugin não lê as notas |
| Spec | `editor.save.before` | Conferir IDs repetidos e critério vazio ao salvar | **Pronto** |
| Perguntas | `bot item set --status needs-you --ask --option` | A pergunta aparece no item, na caixa de atividade e no celular | **Pronto** |
| Aceite | `bot item add --done-means` | O item do Orca recebe os critérios. Hoje o campo fica vazio | **Pronto** |
| Código | `worktree set --workspace-status --comment` | O quadro do Orca anda junto com a entrega | **Pronto** |
| Código | `worktree create --reference` ou `reference add` | Issue e PR ligados ao workspace | **Pronto** |
| Código | Gancho `agent.tool.before` | Recusar escrita fora dos caminhos aprovados | **Provar**. Só o Claude Code espera a resposta, e só em máquina local |
| Prova | Navegador do Orca e emulador | QA abre a tela, captura e anexa ao critério | **Pronto** |
| Prova | `tab annotations` | Ler as notas do Design Mode que a pessoa ainda não enviou | **Pronto** |
| Revisão | `file diff`, `file open --line` | Abrir no Orca o ponto exato. Já em uso | **Pronto** |
| Revisão | Notas em diff com **Send to agent** | Quem prefere o diff do Orca envia as notas ao orquestrador | **Provar**. A CLI não expõe as notas |
| Revisão | `sidebar.sourceControl.toggle`, `sidebar.checks.toggle` | Mostrar os painéis nativos na hora certa | **Pronto** |
| PR | `automations watch-pr` | Acordar o orquestrador em CI, revisão, comentário, conflito ou merge | **Provar**. Exige o app do Orca no GitHub |
| Operação | `github.deploy_finished`, `github.security_alert`, `linear.assigned` | Um evento vira pedido com origem | **Provar**. Exige os conectores |
| Estado | `agent.status.changed` | Atualizar a tela por evento em vez de consulta repetida | **Pronto** |
| Compartilhar | `artifacts share` | Publica um link. Só com pedido explícito | **Pronto** |

**Limites confirmados.** Um plugin não contribui skills, fontes de tarefas nem cartões na barra lateral: esses campos do manifesto são reservados. A resposta a um item não substitui a aprovação no painel, porque a conversa não prova quem autorizou.

## Revisão de código: qual tela usar

A revisão do Legion continua sendo a oficial, porque trava a revisão exata, guarda o que foi visto e devolve os comentários ao responsável. O diff do Orca entra como atalho para ler com calma e editar.

Unir as duas depende de o Orca expor as notas do diff a plugins. Vale pedir isso ao projeto.

## ADLC: os dois sentidos

**A equipe de agentes que faz o software.** Cada perfil é tratado como algo versionado. Trocar o modelo, a instrução ou uma skill cria uma versão. Antes de promover, a mesma bateria de tarefas roda nas duas versões. O `scripts/benchmark.mjs` já coleta e pontua. Falta a tela e o critério de promoção.

**Software que contém agentes.** Um produto com IA não é comprovado só com teste que passa ou falha. A spec ganha três blocos: comportamento esperado, limites que nunca podem ser quebrados e casos de avaliação com nota mínima. A rota **Agente de IA** troca a etapa de aceite por uma avaliação repetida, com a taxa de acerto e os casos que pioraram.

## Ordem sugerida

| Etapa | Entrega | Por que nesta ordem |
|---|---|---|
| 0 | Uma entrega real que altera código | O fluxo de escrita só rodou em simulação |
| 1 | Formato com IDs, leitura da convenção do projeto, `done-means` e status do workspace | Base de tudo, com pouca tela |
| 2 | Editor `.spec.md`, perguntas e cobertura | É onde a pessoa passa a sentir a diferença |
| 3 | Revisão por requisito e descrição do PR com cobertura | Depende dos IDs |
| 4 | Depois do PR até o merge | Precisa do conector do GitHub |
| 5 | Qualidade da equipe, limite de caminhos e rota Agente de IA | Precisa de histórico para comparar |

## O que não fazer

- Não gerar quatro documentos para uma mudança pequena.
- Não exigir um formato novo em projetos que já têm o seu.
- Não atualizar a spec em silêncio para ela combinar com o código.
- Não trocar a autorização no painel por uma resposta no chat.
- Não refazer no Legion o editor de Markdown, o quadro ou os checks do Orca.

## Referências

- Orca: [notas em diff](https://www.onorca.dev/docs/review/annotate-ai-diff), [Markdown](https://www.onorca.dev/docs/editing/markdown), [revisões e Actions](https://www.onorca.dev/docs/review/github), [Design Mode](https://www.onorca.dev/docs/browser/design-mode), [status do workspace](https://www.onorca.dev/docs/cli/worktree-checkpoints)
- [GitHub Spec Kit](https://github.github.com/spec-kit/): regras do projeto, esclarecimento e análise de consistência
- [Kiro](https://kiro.dev/docs/specs/feature-specs/): critérios no formato condição e resultado, tarefas ligadas a requisitos
- [OpenSpec](https://github.com/Fission-AI/OpenSpec): mudança separada da spec vigente e incorporada ao terminar
- [IBM · ADLC](https://www.ibm.com/think/topics/agent-development-lifecycle-adlc): avaliação e observação em todas as fases
- [Marmelab](https://marmelab.com/blog/2025/11/12/spec-driven-development-waterfall-strikes-back.html): crítica ao excesso de documentação
