## Fluxo pelo bot em foco e entregas em paralelo

A aba **Fluxo** agora acompanha o chat de bot aberto no Orca: selecionar um bot na lateral abre a equipe que tem esse bot como orquestrador, sem lista nem botão de voltar. Sem bot em foco, o Fluxo mostra a tela animada **Nenhum bot selecionado**, com atalhos para as equipes; um bot que ainda não tem equipe ganha o convite **Configurar equipe**. A aba **Equipe** abre numa lista de cartões, e tocar em uma equipe abre a configuração dela.

### Entregas em paralelo

O modo **Agora** agrupa as entregas abertas em **Precisa de você**, **Em andamento** e **Na fila**. Cada cartão mostra as etapas em colunas por onda (concluída, rodando, aguardando sessão, sua decisão ou bloqueada), a próxima ação e o progresso, com animação quando uma entrega muda de grupo. O rodapé mostra as **Sessões do computador**, com quem ocupa cada vaga. O **Histórico** filtra as encerradas por período, resultado e busca por título ou `#item`. A nova entrega começa por um campo curto com prévia da rota, e uma equipe recém-ativada mostra o cartão **Equipe pronta**.

### Ativação estável

A ativação do orquestrador passa a apontar para um caminho estável do coordenador, e continua valendo depois de atualizar o plugin.

### Como atualizar

Atualize o plugin pelo Orca. Se o Fluxo mostrar **Falta 1 passo para usar a equipe**, escolha **Ativar o orquestrador** uma última vez para gravar o caminho estável. Sem bot em foco, o painel não reabre mais na última equipe: selecione o bot na lateral ou toque na equipe na tela de espera. O **Domínio padrão** da Configuração continua valendo. A interface foi testada em Chromium com dados simulados, nos temas claro e escuro, de 320 a 1100 px.
