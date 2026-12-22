## Revisão de código em uma aba do Orca

Revisar um PR grande no painel lateral era difícil, e quem encontrava um problema depois de aprovar não tinha como voltar atrás. Agora **Abrir em aba** leva a revisão para uma aba central do Orca.

- **Leitura**: um arquivo por vez, com cores de sintaxe, destaque no trecho que mudou e lista por pasta com filtro. Marcar **Visto** abre o próximo arquivo por ver.
- **Comentários**: escreva na linha ou use **Sugerir alteração** para mandar o código que você quer.
- **Editar no Orca**: abre o arquivo na linha escolhida. **Usar minhas alterações** devolve a nova versão para QA, revisão e sua aprovação.
- **Voltar atrás**: na aba, você pode pedir ajustes ou usar suas alterações até a criação dos PRs começar. A aprovação é desfeita, e a mudança entra em novos commits.
- **Rodadas**: arquivos com diff idêntico continuam vistos na rodada seguinte.

## Pull requests mais simples

- Cada PR aparece em um card compacto. **Editar** abre no próprio card o título, o modelo, o texto com prévia e a opção de Draft.
- **Excluir** tira o PR da entrega sem apagar branch nem commits, e **Restaurar** desfaz. Sem nenhum PR, use **Concluir sem PR**.
- Depois da aprovação, a ação da etapa vem primeiro e o código fica abaixo, para consulta.

## Painel e chat em tempo real

- O que o bot registra no chat aparece no painel em menos de um segundo.
- Aprovar, preparar branches, pedir ajustes e retomar pedem que o bot continue na mesma conversa. Se o Orca tiver fechado o chat da entrega, o Legion o reabre em segundo plano.
- O bot registra a entrega antes de resolver o escopo. A pergunta aparece no Fluxo, e a resposta entra no pedido.
- O tempo total para quando a entrega é cancelada ou fica travada em uma etapa.
- **Etapas da entrega** mostra a etapa atual quando recolhida e a lista completa quando aberta.
- O cabeçalho da entrega ficou menor, e um clique copia o nome da branch.

## Setup

- Agentes e modelos sugeridos seguem o que o Orca oferece no computador. O Resumo mostra quais modelos a equipe vai usar.
- O bot aberto no Orca vem selecionado, e as anotações que ele acrescentou às próprias instruções são preservadas.

### Como atualizar

Atualize o plugin e reative o orquestrador em **Equipe → Ativação** quando nenhuma entrega estiver em andamento. Depois, abra uma conversa nova para carregar as instruções.
