# Orquestração de entregas

[Legion](../README.md) · [Plugin](plugin.md) · [Equipe](equipe.md) · **Orquestração** · [Pacote portátil](instalacao.md) · [Publicação](publicacao.md)

O Orchestrator coordena o trabalho no grupo. O [painel do plugin](plugin.md#o-que-o-painel-mede) apresenta o que os bots registram nos itens. Você define onde parar e aprova o plano na conversa antes de qualquer implementação.

Para preparar os bots, consulte [Equipe e perfis](equipe.md#comece-com-o-orchestrator).

## Primeira triagem

No grupo do Orca, envie o pedido ao Orchestrator. Substitua `org/repo#123` pela referência de uma issue conhecida.

> Investigue org/repo#123 com o Researcher. Aguarde a resposta final e me diga qual repositório está envolvido, quais fontes vocês consultaram e o que falta confirmar. Pare antes do planejamento.

Se faltar uma resposta, confira se o bot recebeu a mensagem antes de reenviar. O recibo confirma o registro da mensagem. A etapa termina quando o bot responde com o resultado ou informa o bloqueio.

## As cinco rotas

![As cinco rotas do Orchestrator, da consulta direta à mudança crítica com revisão de arquitetura. Toda implementação exige aprovação e a entrega completa exige QA e revisão independente.](assets/fluxo.svg)

[Abrir o diagrama](assets/fluxo.svg) · [Consultar a versão HTML](fluxo.html)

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

Uma correção pontual exige novos pareceres sobre a revisão final e reteste do impacto. Mudanças de escopo voltam ao Planner e exigem nova aprovação. [Como simular as rotas e medir consumo](instalacao.md#simular-o-fluxo-adaptativo).

Publicar a branch ou abrir um PR em rascunho exige autorização. Merge, deploy, alterações em issues e reviews formais também dependem de um pedido explícito.

## Progresso na conversa

Em uma entrega complexa ou crítica, peça “mostre o progresso por frente e revisão”. O Orchestrator usa os marcos do item para apresentar a situação mais recente, o que depende de você e o histórico navegável. Selecione um marco para comparar os pareceres daquela revisão. Cada painel indica a data do último marco. Uma nova consulta reflete as mudanças seguintes.

Para ver o painel no chat, habilite as visualizações e use Python 3.9+. Sem esses recursos ou em itens antigos sem marcos, o Orchestrator responde em texto. Veja [formato, exemplo e validação](../skills/legion-orchestrator/painel.md).
