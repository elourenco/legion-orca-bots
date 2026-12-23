# Legion no Orca

[Legion](../README.md) · [Equipe](equipe.md) · [Orquestração](orquestracao.md) · [Instalação offline](instalacao.md) · [Publicação](publicacao.md)

## Instalação

Use Orca Desktop 1.4.313 ou posterior com a CLI local disponível. A ativação direta ou offline exige Python 3.9+ em macOS ou Linux. O worker e o coordenador usam SQLite local e exigem suporte a `node:sqlite`. Confira a [matriz de provedores](provedores.md) antes do primeiro despacho.

1. Em **Plugins → Buscar plugins**, procure **Legion**, de **elourenco**. Confira a origem e os acessos antes de ativar.
2. Para criar um cadastro, vá a **Espaços de Trabalho → Bots → + → Novo bot**, selecione a máquina local e escolha o agente do orquestrador. Confirme o cadastro no inventário do painel.
3. Abra o Legion, confirme os projetos e vincule o bot individual em **Equipe**. Depois, siga [a ativação do orquestrador](instalacao-dominio.md).

### Alternativas e atualizações

| Origem | Como instalar ou atualizar |
| --- | --- |
| Catálogo | Use **Plugins** para instalar e **Atualizações** para conferir versões disponíveis. |
| Pasta ou ZIP extraído | Em **Adicionar plugin → De uma pasta**, selecione a pasta que contém `orca-plugin.json`. O ID local é `local.legion`. |
| URL Git | Use **Adicionar plugin → De uma URL Git** e informe `https://github.com/elourenco/legion-orca-bots.git`. Uma instalação fixada por SHA permanece nessa revisão. |

Evite manter duas instalações ativas do Legion. A atualização do plugin tem ciclo próprio. A [ativação do bot](instalacao-dominio.md) grava a identidade do orquestrador e aponta para o caminho fixo `~/.orca/legion/coordinator.mjs`. O Orca instala cada versão em uma pasta nova, então o worker regrava esse arquivo ao iniciar com o caminho absoluto do `plugin/coordinator.mjs` da instalação ativa, em escrita atômica com permissão 0600 e sem seguir links. O arquivo só importa esse caminho: não há shell nem argumentos fixos. Atualizar o plugin, inclusive com `orca plugin update`, não exige nova ativação. Com duas instalações, vale a do último worker iniciado. Bots ativados antes dessa mudança citam a pasta da versão antiga: a prévia pede uma última reativação para passar ao caminho fixo. As edições de perfis e rotas do domínio são feitas pelo painel.

## Selecionar os projetos

Na primeira abertura, antes de existir uma equipe, o painel mostra uma tela de boas-vindas com o logo animado, uma frase sobre o Legion e o botão **Configurar o Legion**. Ela aparece uma vez só: a marca de vista fica na tabela `flags` de `~/.orca/legion/state.sqlite`, então volta depois que esse estado é apagado. Com redução de movimento ativada no sistema, a tela fica parada. Enquanto não existe equipe, o cabeçalho mostra só a marca: as abas **Fluxo** e **Equipe** e os botões de visão ampliada, atualizar e configuração aparecem depois que o setup salva a primeira equipe.

O setup segue **Orquestrador → Projetos → Resumo** e sempre começa pelo bot, que você escolhe ou cria. **Voltar**, no topo de cada etapa, segue a ordem inversa: do Resumo para Projetos, de Projetos para o Orquestrador, e do Orquestrador para fora do setup — as boas-vindas quando ainda não há equipe, ou o Fluxo. O setup guarda a etapa e as escolhas no armazenamento do plugin por até 12 horas. Assim, se o painel for recriado (por exemplo, ao sair para criar o bot no Orca), ele volta para onde estava, desde que os mesmos projetos ainda existam. Concluir ou sair do setup apaga esse progresso. Uma equipe salva que ainda precisa do orquestrador mostra só **Orquestrador → Resumo**, e abre direto no Resumo quando o bot já está vinculado. No Resumo, **Trocar** o bot volta direto para lá. Um único projeto é selecionado sozinho, sem passar pela etapa Projetos. Com grupos ou vários projetos, o setup sugere o grupo do projeto em foco, com os repositórios e o projeto principal. A etapa tem duas abas: **Grupos** lista os grupos do Orca, e **Projetos** permite marcar projetos de grupos diferentes e os avulsos. O botão de continuar aparece depois da escolha. Ao escolher um grupo com mais de um projeto, os projetos aparecem como chips e o **projeto principal** já vem marcado: o projeto em foco, o principal de uma equipe salva com os mesmos projetos, ou o primeiro. Um clique em outro chip troca. Na aba **Projetos**, o principal é escolhido sozinho pela mesma regra, sem nada para marcar. O principal é a pasta de trabalho do orquestrador, recebe os passos sem projeto definido e é onde o resultado final é integrado. Sem projetos, a tela explica como adicionar um no Orca e confere de novo a cada poucos segundos.

Uma equipe com exatamente os mesmos projetos é reutilizada sem perguntar. Se ela já tem um bot vinculado, esse bot continua como orquestrador, e o Resumo avisa. Se o grupo mudou, o Resumo propõe atualizar a composição da equipe salva, sem perder os perfis. Sem equipe, o setup usa a padrão de 8 perfis, ajustada ao computador: o setup lê no Orca os agentes instalados e os modelos de cada um e sugere só o que existe ali. Um perfil cujo agente falta passa a usar um instalado, de preferência diferente do de quem escreve o código. Um modelo que saiu do catálogo dá lugar ao mais novo da mesma família. Com um provedor só, quem implementa, testa e revisa recebe modelos diferentes quando o catálogo permite. Só ficam marcados os MCPs sugeridos que existem no Orca. O Resumo lista os modelos sugeridos, os perfis que mudaram, os MCPs marcados e avisa se o Orca não listou os modelos de algum agente. Em uma equipe salva nada é trocado: o Resumo aponta os perfis que dependem de um agente ou modelo ausente. **Personalizar** abre a equipe sugerida. Entregas abertas continuam vinculadas à revisão anterior.

Na etapa Orquestrador, um único bot livre já vem selecionado para você confirmar. Um bot com SOUL.md própria aparece como **Em uso**: ele não é escolhido sozinho, e o setup recomenda criar um só para o Legion. A exceção é o bot cujo chat está aberto no Orca, ou o criado durante o setup: ele já vem selecionado, com o aviso sobre as instruções. Seções que o bot acrescentar no fim da SOUL.md depois da ativação são dele: não desfazem a ativação e continuam no arquivo nas próximas. Usar o atual continua possível, com a confirmação descrita abaixo. Com vários, o setup recomenda o de mesmo nome da equipe ou o que já tem a skill Legion. Qualquer agente que o Orca saiba iniciar serve como orquestrador. Bots ignorados aparecem com o motivo: já coordena outra equipe (exclua essa equipe para liberar o bot), está em outro computador ou tem um `bot.json` divergente. Sem nenhum bot no computador, a tela mostra como criar o primeiro no Orca, com o agente e o modelo sugeridos. Se já houver outro bot, **Copiar pedido de criação** prepara o `orca bot create --offer`, que o Orca só aceita no chat de um bot. A tela detecta sozinha quando o bot aparece.

**Configurar tudo** salva a equipe, vincula o bot e ativa o orquestrador com backup, na mesma sequência da Ativação. A conclusão confere os projetos e se os agentes e modelos dos especialistas existem no Orca; quando falta algum, ela diz quais perfis pedem ajuste. O login de cada agente continua a cargo do Orca. O bot criado pelo **pedido de criação** do Legion tem só a apresentação inicial, que é substituída sem outra confirmação, com backup. Se o bot já está em uso, com SOUL.md ou skill próprias ou outro vínculo, o setup para em **O bot já está em uso**: lista os arquivos que serão substituídos, lembra que o conteúdo atual vai para o backup em `~/.orca` e só segue com **Substituir e ativar** depois que você marca a confirmação. Se a prévia mudar no meio do caminho, a nova aparece antes de gravar. **Revisar na Ativação** leva para **Equipe → Ativação**, que oferece a mesma confirmação. O setup não tem **Fazer depois**. Quando a configuração para, **Voltar** leva ao Resumo. Se você sair do setup depois disso, a equipe que já foi salva abre no Fluxo, que mostra **Falta 1 passo para usar a equipe**, com o atalho de volta ao setup. O mesmo aviso aparece quando o bot está vinculado, mas a ativação não confere, por exemplo depois de reinstalar o plugin. Para configurar outra equipe, use **Equipe → Nova equipe**. Em **Resumo → Personalizar**, a **Equipe sugerida** mostra o orquestrador no centro e os especialistas em volta: as linhas se desenham ao abrir, um pulso corre do orquestrador para cada perfil e passar o mouse acende a linha do perfil. Ela não oferece mais a **Configuração avançada**; o cadastro por pasta e repositórios das versões anteriores continua na tela de quando o Orca ainda não tem projetos.

Confira raízes e aliases em **Configuração → Projetos**. Após mover um checkout, revise os caminhos encontrados no Orca antes de salvar. A troca de identidade do projeto exige nova seleção. A exportação privada inclui caminhos locais. Antes de gravar a primeira seleção, siga os cuidados de [migração e reversão](compatibilidade.md#seleção-de-projetos-e-banco-v2).

## Começar no chat

No **Home do responsável** do orquestrador local, peça uma consulta, um plano ou uma entrega. Informe o objetivo e os projetos quando houver mais de um alvo possível. O bot registra a entrega assim que identifica o objetivo e o projeto, e ela aparece em **Fluxo**. Se faltar definir o escopo, a entrega fica em **Precisa de você** com a pergunta até você responder no chat. A resposta passa a fazer parte da demanda. Acompanhe em **Fluxo**. Consultas já concluídas ficam no **Histórico**. Em instalações antigas, confira a prévia da ativação para atualizar as instruções e o caminho do coordenador.

Ao criar um item, o coordenador confere até 12 entradas no Home e reserva um hash do último pedido, sem gravar o histórico. Se o trecho estiver cortado ou o pedido não aparecer, confira o item no Orca. Uma repetição literal, inclusive após limpar o chat, pode exigir indicar outro item explicitamente. O Orca conserva o ID público da sessão ao limpar a conversa.

O comando interno `- intake` usa o UID do item confirmado no Home como identidade estável da demanda. O coordenador reserva o item no SQLite junto com a execução antes de solicitar a Run. Uma repetição recupera a execução existente, mesmo depois de encerrada. Em caso de falha ao adicionar o item, confira o histórico de itens no Orca antes de prosseguir. O comando `clarify` registra a pergunta de escopo e a resposta antes do primeiro trabalho. Enquanto a pergunta estiver aberta, nenhuma etapa avança. Uma Run incerta exige verificar o objetivo e usar `recover`. Nunca escolha uma Run pelo título sozinho.

Quando você confirma uma ação no Fluxo, o Legion registra a mudança e avisa automaticamente o orquestrador vinculado. Se a ação liberou trabalho, como aprovar o plano, preparar as branches, pedir ajustes ou retomar, o aviso pede que o bot continue na mesma conversa. Pausa e parada pedem só a conferência. O cancelamento pede também o encerramento do item. Se o Orca tiver fechado a aba da conversa, o Legion a reabre em segundo plano. Uma conversa excluída não pode ser recuperada. Se o aviso ficar sem confirmação, confira a conversa e use **Avisar o Legion** na mesma versão. Não repita a ação.

**Nova entrega** mantém simulação e fila disponíveis quando o chat estiver indisponível. **Avisar o Legion** solicita uma conferência. Em caso de dúvida, repita o aviso na mesma versão para consultar o recibo. Histórico incompleto, troca de conversa ou ausência de recibo podem impedir a confirmação. O painel acompanha as transições gravadas pelo coordenador. O envio ou a resposta do chat não conclui etapas nem autoriza escrita. Use o controle de decisão no Fluxo.

## O que o painel mede

- **Fluxo** mostra fila, decisões, etapas, tentativas, sessões, evidências e exportação de relatórios. A estratégia simulada apresenta a rota escolhida e seu plano de etapas. O Fluxo acompanha o chat de bot aberto no Orca: ao selecionar um bot na lateral, ele abre a equipe que tem esse bot como orquestrador. Sem bot em foco, aparece a tela **Nenhum bot selecionado**, com atalhos para as equipes; um bot sem equipe ganha o convite **Configurar equipe**. O modo **Agora** agrupa as entregas abertas em **Precisa de você**, **Em andamento** e **Na fila**, com as etapas de cada uma em colunas por onda, e o rodapé mostra as **Sessões do computador** em uso. O **Histórico** filtra as encerradas por período, resultado e busca por título ou `#item`.
- **Equipe** abre na lista de equipes; tocar em uma abre a configuração dela, com **← Equipes** para voltar. Ela gerencia o vínculo local, os sete especialistas de referência e perfis adicionais, a Biblioteca, o diagnóstico, as integrações, as rotas, a migração e a exclusão da equipe.
- **Configuração** controla o domínio padrão, a retomada da visualização, os repositórios, o limite global de sessões e as políticas por domínio. Inclui memória revisada, exportação e revisões recuperáveis.

A barra de status e os comandos **Legion · Abrir fluxo**, **Nova entrega**, **Abrir decisões** e **Consultar estado** partem do contexto local. Use **Legion · Visão ampliada** para abrir a mesma interface em um editor `.legion`. O [cartão no chat](mcp-app.md) é opcional e depende de cadastro e suporte do Orca.

O painel distingue contagem de tokens observada de medida indisponível. Uma tentativa em estado incerto exige reconciliação antes de repetir. Evidências e pareceres precisam corresponder à revisão da entrega.

### Acompanhar uma execução

Abra uma entrega em **Fluxo → Painel**. Selecione um papel para ver suas etapas ou uma linha para inspecionar a etapa. Selecione novamente para fechar. **Etapas da entrega** começa compacta, com a etapa corrente ou as que rodam em paralelo. Selecione o título para expandir a lista completa. A escolha fica salva. **Resumo** mantém a lista anterior com escopo, decisões e controles. O grafo, a atividade e as evidências continuam disponíveis para a mesma execução.

O andamento conta as etapas do grafo expandido, sem os marcadores de início e fim. Reabrir uma etapa pode reduzir a fração concluída. As tentativas aparecem separadamente. O tempo total para enquanto uma etapa cancelada ou com falha deixa a entrega bloqueada, sem trabalho em execução nem decisão aberta, e volta a contar de onde parou na nova tentativa. O tempo de trabalho conta uma vez os intervalos simultâneos. Espera cobre os períodos observados de fila, decisão e pausa sem trabalho concorrente. O restante fica sem classificação.

O cartão de tokens mostra o total reportado ou, se ausente, as medidas disponíveis de entrada e saída. Abra o cartão para conferir cobertura, cache e consumo por tentativa. Zero é uma medição e o traço indica ausência de dados. O chat do orquestrador fica fora da soma.

Com atualização automática, o painel visível recebe avisos do worker. Alterações de outros processos são consultadas no SQLite duas vezes por segundo, então o que o bot grava no chat aparece no painel em até cerca de um segundo. A consulta periódica configurada recupera avisos perdidos. Em modo manual use **Atualizar**. Consulte a [compatibilidade e os modos degradados](compatibilidade.md).

### Histórico de itens anteriores

Em **Fluxo**, a seção de itens anteriores preserva a consulta de bots e marcos legados. Ela usa a origem registrada no Orca. A [visualização anterior](painel.html) e o [formato dos marcos](../skills/legion-orchestrator/painel.md) servem de referência histórica.

## Idioma

O painel segue o idioma do Orca (**Configurações → Idioma**): English, 中文（简体）, 繁體中文（台灣）, 한국어, 日本語, Español, Français, Português (Brasil), Русский, Türkçe e Deutsch. Um idioma fora da lista usa inglês, como o próprio Orca. O worker recebe o idioma do painel ao abrir e o guarda em `~/.orca/legion/state.sqlite`, para que as mensagens dele e os [cartões do chat](mcp-app.md) usem o mesmo. O que o Legion escreve para os bots e agentes (SOUL, skills, briefings, pedidos enviados pelo cartão), os commits, os PRs e os documentos continuam em português, como antes. Os catálogos ficam em `plugin/locales/`; `node scripts/i18n-extrair.mjs --faltando` lista os textos novos ainda sem tradução, e `scripts/i18n.test.mjs` falha enquanto houver algum.

## Preferências do painel

Selecione o domínio padrão e a tela inicial em **Configuração → Geral**. A retomada restaura a visualização. Ela nunca equivale a aprovar ou repetir um despacho. A configuração de atualização automática depende de **Fluxo** visível e da primeira página.

## Configurar ou atualizar os perfis

Use **Equipe → Perfis e acessos** para criar, revisar e publicar perfis no domínio. Use **Salvar rascunho** se quiser deixar a versão em uso ativa. Para trazer instruções ou skills de um cadastro anterior, use **Equipe → Migração**, selecione as origens locais por papel, compare e confirme. [Perfis e migração](equipe.md)

## Acessos e recuperação

O Orca identifica o Legion como **Acesso total** porque o worker é confiável e roda com os privilégios da conta local. O manifesto declara `storage:own` para estado do painel, `workspace:read` para contexto de projetos e workspaces e `notifications:show` para avisos. O worker verifica o cadastro local e usa a CLI do Orca. O estado de domínio e execução fica em `~/.orca/legion/state.sqlite`.

Limites de domínio, perfil e provedor se acumulam. Os especialistas rodam como workers nativos do Orca, com as contas e os MCPs configurados nele. A escrita só acontece em etapas de escrita, depois da aprovação do plano, e a publicação continua pedindo sua aprovação. [Provedores](provedores.md) · [Política de MCPs](politica-mcp.md)

A ativação protege arquivos por hash, registra o vínculo em `~/.orca/legion-managed.json` e salva um backup em `~/.orca/legion-backup-*`. Preserve personalizações e alterações concorrentes. Se a aplicação for interrompida, mantenha o Orca fechado, siga `mudancas.json` no backup e compare versões antes de restaurar os arquivos e o registro correspondente. Os diretórios de backup e destino precisam estar no mesmo sistema de arquivos. [Recuperação e prévia](instalacao-dominio.md)

## Publicar no catálogo comunitário

Use o [guia de publicação](publicacao.md) para revisar o manifesto, a nota, o ZIP e os testes. O [catálogo comunitário](https://github.com/stablyai/orca-community-plugins) indexa a versão publicada. O [status da listagem](https://orca.dev/plugins/elourenco/legion-orca-bots) é independente da validação local.

## Revisão humana e publicação

Em uma nova entrega de código, aprove o plano em **Fluxo** e selecione **Escolher branches e worktrees**. Para cada projeto, confira a base e escolha uma branch nova ou uma já aberta em worktree limpa e registrada no Orca. A estratégia isolada exclui o checkout principal. O painel prepara e vincula as worktrees. O responsável não precisa pedir aos agentes que as criem novamente.

Depois da integração e dos pareceres, abra **Revisar diff final**. O painel compara o ancestral comum com o conteúdo congelado e inclui arquivos novos elegíveis. O atalho **Diff local no Orca** abre apenas as diferenças locais do arquivo. A lista mostra uma linha por arquivo, com filtro a partir de nove arquivos. Abra um arquivo para ler o código na tela inteira do painel ou, na **Visão ampliada**, ao lado da lista. **Visto e próximo** marca o arquivo e abre o próximo por ver. **Abrir em aba** leva a revisão para uma aba central do Orca, no workspace do bot, com a lista e o código lado a lado. A aba e o painel mostram a mesma revisão: o que você marca, comenta ou aprova em um aparece no outro. O diff nativo da branch inteira fica na worktree da entrega, em **Controle de Código-Fonte**.

Na aba, um arquivo aparece por vez, com cores de sintaxe e destaque no trecho que mudou dentro da linha. Marcar **Visto** abre o próximo arquivo por ver. **Concluir revisão** reúne **Aprovar** e **Pedir ajustes**. Os atalhos são **J** e **K** para trocar de arquivo, **V** para marcar como visto, **/** para filtrar, **⌘ Enter** para enviar e **Esc** para fechar. Para aprovar, marque todos os arquivos como vistos.

Há três formas de mudar algo durante a revisão:

- **Comentar:** passe o mouse sobre a linha e use **+** na aba, ou selecione o número da linha no painel. Na aba, **Sugerir alteração** copia a linha para você escrever o código que deseja.
- **Pedir ajustes:** o Developer recebe sua orientação e os comentários, e a entrega volta para QA, revisão e sua aprovação.
- **Editar no Orca:** abre o arquivo na worktree da entrega, na linha escolhida. Depois de salvar, selecione **Usar minhas alterações**. Reviewer e QA conferem a nova versão, e ela volta para sua aprovação. Os comentários ainda não enviados continuam na revisão.

Na aba, essas opções valem também depois da aprovação, até começar a criação dos PRs. Pedir ajustes ou usar suas alterações desfaz a aprovação. Os commits já feitos ficam na branch, e a mudança entra em novos commits. Com o PR criado, os ajustes seguem nele. As rodadas anteriores permanecem disponíveis para consulta. Na nova rodada, os arquivos com diff idêntico continuam vistos, e só os que mudaram pedem uma nova leitura. Depois da aprovação, o painel mostra primeiro a ação da etapa, e **O que mudou** mantém o código logo abaixo, para consulta.

Autorize separadamente os commits, o push e os PRs. Por padrão, o Legion agrupa implementação e testes por repositório e sugere o título da entrega como mensagem. Também pode consolidar em um commit. Revise as mensagens e o destino antes de confirmar. O PR usa o template do projeto na referência local da branch padrão remota ou, na ausência dessa referência, na base fixada. Sem modelo aplicável, oferece os templates da skill legion-pull-request. Cada PR aparece em um card compacto. **Editar** abre no próprio card o título, o modelo, o texto completo em Markdown com prévia e a opção de Draft. O resumo do card é o primeiro parágrafo do texto e acompanha a troca de modelo. Salvar não publica o PR. **Excluir** tira o PR da entrega sem apagar branch nem commits, e **Restaurar** desfaz enquanto a entrega estiver aberta. Se nenhum PR restar, use **Concluir sem PR**.

A entrega termina no Legion quando todos os projetos com mudança têm recibo, inclusive Draft, exceto os que você excluiu. O vínculo do PR no Orca e o aviso ao coordenador são posteriores à gravação do recibo. A atualização do item do chat depende do coordenador e das regras do Orca. Não há acompanhamento do merge. A CI remota indisponível antes do push não é contabilizada como executada. Uma falha conhecida impede a verificação.

### Limites e recuperação

- O destino é origin do mesmo repositório no GitHub.com. Requer Git e gh autenticado. Não há push forçado. O checkout precisa permanecer na branch aprovada. Um remoto divergente, staging prévio, hooks de commit ativos ou alterações após o aceite bloqueiam a operação.
- Cada repositório admite até 400 arquivos e 768 KiB de diff textual. Binários, submódulos, symlinks e caminhos proibidos ficam bloqueados. Diffs com mais de 2.500 linhas usam texto simples. O conjunto de revisões tem limite de 10 MiB na inspeção. Diffs e comentários ficam no SQLite local. Proteja-o como código-fonte.
- Um resultado parcial conserva os recibos. Retome somente as pendências. Após uma criação incerta, o Legion verifica o PR pelo destino, branch, SHA e conteúdo. Sem confirmação não repete a criação. Uma worktree sem recibo e sem identificador de retomada exige reconciliação manual. Não apague uma trava de índice sem conferir o processo Git e o estado do checkout.
- A mudança vale para novas entregas gerenciadas. Consultas, investigações, planos e entregas preexistentes preservam o fluxo anterior. Não há migração de schema. Antes de reverter o código, conclua ou preserve as execuções gerenciadas em um perfil separado. Voltar a versão não desfaz branches, commits, push ou PRs.
