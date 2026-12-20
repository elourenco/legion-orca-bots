## Setup em três etapas

Na primeira vez, o painel abre numa tela de boas-vindas com o logo animado. O setup segue **Projetos → Orquestrador → Resumo**, com **Voltar** em cada etapa, e abre direto no Resumo quando nada precisa de escolha. O progresso fica salvo se o painel for recriado no meio do caminho. Projetos podem vir de um grupo do Orca ou ser escolhidos um a um, sem exigir projeto principal. Quando nenhum bot serve, o setup explica o motivo de cada um e oferece o pedido de criação, detectando sozinho o bot novo. **Configurar tudo** salva a equipe, vincula o bot, faz backup, ativa o orquestrador e confere os projetos. Em **Personalizar**, a equipe sugerida aparece num diagrama animado e o editor de perfil ficou mais legível. A tela final abre a conversa com o bot ou o Fluxo, e o setup termina ali. Se a configuração parar e você sair, o Fluxo mostra **Falta 1 passo para usar a equipe**, que também aparece quando a ativação não confere depois de reinstalar o plugin.

### Especialistas com as contas do Orca

Os especialistas agora rodam como workers nativos do Orca (`orchestration worker-start`), com o agente, o modelo e o esforço do perfil e a conta configurada no Orca. O Legion não pede mais chave de API e não roda mais a sandbox própria. O worker recebe o briefing com as regras do perfil, entrega por `worker_done`, e o Fluxo lê dali o resultado. Cada nova tentativa cria a própria Task; um início recusado pelo Orca falha sem travar a etapa; o prazo conta do início real do worker e, vencido, vira falha repetível. O diagnóstico do perfil confere o modelo e o esforço no `orca agent models`. Os limites de escrita, comandos, rede e MCP agora são instruções do briefing, e a etapa **Revisar arquivos** deixou de existir: os especialistas de escrita alteram a worktree direto.

### Fluxo em lista de equipes

A aba Fluxo abre numa lista de cartões, um por equipe, com projetos, bot e estado ao vivo. Tocar em um cartão abre o fluxo da equipe, com **← Equipes** para voltar. **Configurar outra equipe** fica no fim da lista.

### Como atualizar

Atualize o plugin pelo Orca. As equipes atuais continuam válidas. Se o Fluxo mostrar **Falta 1 passo para usar a equipe**, escolha **Ativar o orquestrador** com o bot sem conversas em andamento. Isso acontece, por exemplo, quando o plugin foi reinstalado de outra pasta e a identidade do bot aponta para o coordenador anterior. A interface foi testada em Chromium com dados simulados, nos temas claro e escuro, de 320 a 1100 px.
