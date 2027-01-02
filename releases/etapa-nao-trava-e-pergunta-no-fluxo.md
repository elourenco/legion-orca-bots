## A etapa não trava com um pedido direto, e a pergunta aparece no Fluxo

Uma etapa concluída ficava **Em execução** para sempre quando o orquestrador pedia um ajuste direto à mesma sessão. O Orca passa o terminal ao novo pedido, e o Legion recusava qualquer despacho que tivesse perdido o terminal. Agora ele espera esse pedido terminar, colhe o resultado que a etapa registrou e mede junto o que a sessão escreveu depois. **Parar etapa** e **Cancelar** voltam a funcionar nessa situação, e o pedido feito por fora fica registrado na **Atividade**.

O orquestrador passa a registrar no Fluxo a pergunta que faz durante a entrega, e não só antes da primeira etapa. A entrega mostra **Precisa de você**, com a pergunta abaixo do título, e nenhuma etapa nova começa até a resposta. A resposta fica em **Escopo e aceite → Informações solicitadas no chat** e não muda a demanda aprovada. As instruções do orquestrador também proíbem falar com um especialista por fora do coordenador.

Uma entrega com documentação abre uma sessão a menos por rodada. A etapa **Developer: conferir impacto documental** saiu das rotas originais: quem implementa aponta, ao terminar, o que a mudança pede de documentação, e o Technical Writer parte desse apontamento e confere no diff. Na entrega real que motivou esta versão, essa etapa rodou três vezes e respondeu por 32% dos tokens de entrada medidos. Uma rota em que você mudou essa etapa no editor continua como está, e as entregas já abertas mantêm as etapas que tinham, salvo quando o plano ainda não aprovado propõe um ajuste de rota.

A pergunta que pede uma escolha aparece como cartão no próprio chat. O orquestrador passa a usar a ferramenta nativa de pergunta da sessão para qualquer decisão pedida na conversa, inclusive a aprovação do plano e autorizações fora do painel, como o merge. Antes, a maioria ia para o item do Orca, que no chat mostra só um atalho para **Início**. Se você decidir pelo painel com o cartão aberto, o Fluxo avisa que há uma pergunta aberta na conversa: responda ou feche o cartão para o Legion continuar.

Os cartões do Legion no chat ligam sozinhos. **Ativar orquestrador** cadastra a ferramenta no bot no mesmo passo, e a prévia da ativação avisa disso. Em **Equipe → Ativação**, **Cartões no chat** mostra como ficou e oferece **Ligar cartões no chat** para a equipe ativada antes desta versão. Antes era preciso copiar um comando para o terminal, e sem ele o orquestrador respondia só em texto. Um cadastro antigo, de outra instalação, é trocado pelo atual.

As abas **Painel**, **Resumo**, **Grafo**, **Atividade** e **Evidências** ficam à vista em todas as vistas. O Painel deixava de mostrá-las e pedia **Ver detalhes**, que saiu.

A versão dos documentos, ao lado de **Especificação** e **Plano**, virou uma etiqueta igual às do título.

### Como atualizar

Atualize o plugin no Orca e reabra o painel. Em **Equipe → Ativação**, use **Ativar orquestrador** de novo: as novas instruções de pergunta e de condução chegam ao bot pela ativação e valem em uma conversa nova. A mesma ativação liga os cartões de execução e de documentos no chat. Uma entrega que já estava parada nessa situação volta a andar quando o orquestrador conduzir de novo, ou pode ser cancelada no Fluxo. Os perfis, as permissões, os vínculos e as entregas em andamento são preservados.

As mudanças foram testadas com o Orca simulado e conferidas contra o registro de uma entrega real que travou. Elas ainda não rodaram em uma entrega nova com um Orca real, e a economia de tokens é a medida daquela entrega, não uma média.
