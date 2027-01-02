## Cancelamento que termina, e plano e critério lidos junto das ações

**Cancelar agora termina.** Antes, a entrega ficava em **Cancelando** até o orquestrador rodar um turno. Se o especialista já tinha saído, ou se o aviso ao orquestrador não chegava, o cancelamento nunca terminava. O Legion passa a conferir no Orca o especialista de cada etapa que está parando e a encerrar a etapa por conta própria. Entregas que ficaram presas terminam de cancelar quando você abre a lista ou a entrega.

**Revisar e aprovar** abre a especificação que espera a sua aprovação. **Aprovar** e **Pedir ajustes** ficam em uma barra no alto da leitura, na especificação e no plano, e a confirmação continua no painel, com o escopo e a branch. A confirmação também deixa de sumir sem aviso quando a entrega é relida no meio do clique.

**Tarefas do plano.** A lista numerada do plano vira uma lista de tarefas no **Painel**, entre **Etapas da entrega** e os critérios, e no alto do próprio plano. Quem implementa marca a tarefa que começa e a que termina, e a lista anda enquanto a etapa roda. A tarefa em curso aparece sob a frase do momento. Isso vale para as etapas iniciadas depois da atualização; nas anteriores, o estado sai dos critérios citados em cada tarefa.

**Cada critério abre a própria tela.** Tocar em um critério do painel de escudos abre a tela dele, no lugar da gaveta que expandia dentro da lista. Ela entra como uma aba da entrega, com o número do critério, e as outras abas continuam à vista. As ações ficam no topo: **Especificação** e as de cada etapa que registrou trabalho no critério, como **Abrir sessão**, **Orientar** e **Corrigir**. Abaixo vem a leitura: a prova atual, quem trabalhou, os arquivos, os commits e o histórico de evidências. As setas passam ao critério anterior e ao próximo, e **Critérios** volta à lista, na linha lida.

O texto do critério ficou mais fácil de ler. No formato `Quando…, então…`, cada metade ganha a própria linha. Pastas, arquivos e caminhos com marcador, como `docs/specs/<ID>/spec.md`, aparecem em destaque, também na lista e no resultado das etapas.

Outras mudanças de tela: na cena da entrega, o brilho percorre só a parte da etapa em curso, em vez de dar a volta no anel inteiro; a aba **Grafo** da entrega passa a se chamar **Radar**; **Etapas da entrega** sobe para antes dos critérios; os avisos do alto do painel ganham um botão de fechar.

### Como atualizar

Atualize o plugin no Orca e reabra o painel. Os perfis, as permissões, os vínculos e as entregas em andamento são preservados. Não é preciso atualizar o orquestrador para ver as tarefas do plano: a instrução nova vai no briefing de cada etapa.

As telas e o cancelamento foram testados no Chromium e em testes automatizados, com o Orca simulado, nos temas claro e escuro. Não foi conferido com um Orca real se ele aceita do plugin o pedido de parada de um especialista que ainda trabalha; encerrar o que já saiu só depende de uma leitura que o plugin já faz. As imagens do catálogo ainda mostram a tela anterior.
