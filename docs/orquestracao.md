# Orquestração de entregas

[Legion](../README.md) · [Plugin](plugin.md) · [Equipe](equipe.md) · [Rotas](rotas.md)

O orquestrador coordena as etapas de um domínio e registra os resultados da execução. Os especialistas recebem uma tarefa, os limites do perfil e o escopo aprovado. O Orca registra a identidade das sessões supervisionadas.

## Primeira triagem

O caminho mais curto é o chat. No Fluxo vazio, **Abrir chat** abre uma conversa nova com o orquestrador. Se o Orca não puder criá-la, leva ao Home Chat. Peça com suas palavras e diga o projeto. Para definir até onde ir, comece a mensagem com **Consulta**, **Plano** ou **Entrega**. O orquestrador registra a demanda, aciona a rota, e a entrega abre sozinha no painel. Enquanto isso, o painel espera o pedido. O Legion também acompanha as conversas que você abre por conta própria com o orquestrador: quando você escreve em uma delas, o Fluxo e a barra de status mostram que ele está lendo o pedido, e a entrega abre ao ser registrada. Se ele responder sem registrar, **Virar entrega** abre o formulário com o texto que você escreveu. Ao abrir uma conversa pelo painel, o Legion fecha as conversas novas que ficaram vazias. Esse fechamento depende do Orca 1.4.321 ou mais novo; em versões anteriores, o painel avisa qual versão instalar e o restante continua funcionando. **Ajuda Legion** no chat lista os formatos. Para preencher campos, use **Fluxo → + Nova entrega**:

1. Em **Fluxo**, preencha título, repositórios, objetivo e critérios de aceite. Informe a revisão de referência e a origem quando forem relevantes. Escolha **Responder uma consulta**, **Planejar** ou **Entregar com aprovação do plano**.
2. Selecione **Simular estratégia**. Confira a rota, a versão, as ondas, os especialistas e o limite de concorrência. Se faltar evidência para classificar a demanda, resolva a lacuna antes de autorizar a entrega.
3. Com um orquestrador vinculado, escolha **Solicitar consulta e avisar**, **Planejar e avisar o Legion** ou **Apenas salvar na fila**. Na última opção use **Avisar o Legion** quando quiser enviar o identificador ao chat individual. Confira o registro da execução para distinguir o aviso da partida efetiva.
4. Para uma entrega, revise o plano e confirme a decisão em **Fluxo**. Se a etapa propuser alterações de arquivos, confira a prévia e aprove o conteúdo correspondente. Publicação, alterações externas e deploy exigem autorizações próprias.

## As cinco rotas

| Rota | Ponto de partida |
| --- | --- |
| Consulta | Resposta em leitura. Uma lacuna pode acionar investigação. |
| Simples | Ajuste local e reversível, com contrato estável e aceite claro. |
| Média | Mudança de comportamento ou contrato, com plano do Planner. |
| Complexa | Integração, persistência ou sincronização, com análise de dependências e preparação independente conforme a capacidade. |
| Crítica | Risco material ou decisão difícil de reverter, com revisão de arquitetura antes da aprovação. |

Em **Equipe → Rotas**, edite dependências, perfis, condições, recursos e caminhos de correção. Compare, simule a falha de uma etapa e publique a versão validada. O limite efetivo combina a rota com a capacidade disponível. Recursos compartilhados com escrita são serializados. [Grafo, versões e simulação](rotas.md)

## Revisão, recuperação e aceite

- Use a mesma revisão imutável para QA, Reviewer e Design quando este for exigido. Uma correção pede nova verificação do impacto na revisão final. Uma mudança de escopo volta para revisão do plano.
- Os pareceres finais são cegos entre si. QA, Reviewer e Design recebem a revisão, o aceite e os documentos aprovados, mas não o relato do Developer nem o parecer do outro. O Reviewer recebe só a justificativa do congelamento, como a dispensa documental, marcada como alegação a conferir no diff.
- Qualquer parecer reprovado veta a verificação final. Quem desempata é a pessoa responsável, na etapa bloqueada em **Fluxo**:
  - **Corrigir** devolve o trabalho ao responsável com os achados integrais da rodada e renova os pareceres afetados, até duas vezes por origem.
  - **Contestar** reavalia o achado na mesma revisão, sem retrabalho, com o seu argumento. Vale uma vez por parecer e revisão.
  - **Dispensar achado** aceita o risco com justificativa obrigatória. A dispensa aparece em **Evidências** ao lado do parecer original e libera a verificação final.
- Uma pergunta do orquestrador durante a entrega aparece em **Fluxo** como **Precisa de você**, com o texto abaixo do título. As etapas em curso terminam e nenhuma nova começa. Responda na conversa: a resposta fica em **Escopo e aceite** e não muda o que foi aprovado.
- Só o coordenador fala com os especialistas. Se a mesma sessão receber um pedido direto depois de concluir a etapa, o Legion espera esse pedido terminar, mantém o resultado que a etapa registrou e anota o ocorrido na **Atividade**.
- Pause para bloquear novos despachos. Em erro ou cancelamento, confira a etapa, os recibos e o estado da sessão antes de repetir. Preserve as evidências e os resultados em curso quando a resposta estiver incerta.
- O Legion compara o checkout antes e depois de cada etapa e dos testes do projeto. Se não conseguir medir, por exemplo com mais de 2.000 arquivos pendentes no Git, a etapa não começa ou falha com o motivo. Versione, remova ou ignore os arquivos que não fazem parte da entrega e repita.
- Confira critérios, documentação ou dispensa, pareceres e checks exigidos antes de aceitar a entrega. O painel mostra evidências e estados registrados. A decisão continua com o responsável.
- Consulte tempos e consumo por tentativa. Separe tempo de execução, espera por aprovação e retrabalho. Compare somente métricas observadas em condições equivalentes.

## Progresso na conversa

O orquestrador de domínio pode exibir um [cartão MCP opcional](mcp-app.md). Se a conversa oferecer texto, consulte **Fluxo** para abrir as etapas e decisões. Em **Fluxo**, os itens antigos permanecem acessíveis na seção legada. Consulte o [diagrama da entrega](fluxo.html) e use o [roteador Python](instalacao.md#simular-o-fluxo-adaptativo) para comparações offline.
