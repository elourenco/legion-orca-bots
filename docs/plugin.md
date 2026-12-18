# Legion no Orca

[Legion](../README.md) · **Plugin** · [Equipe](equipe.md) · [Orquestração](orquestracao.md) · [Pacote portátil](instalacao.md) · [Publicação](publicacao.md)

Na sala coletiva, o Orca mostra a aba **Início**. Para voltar ao Legion, abra **Espaços de Trabalho → Projetos**, selecione um workspace e use **Legion** na lateral direita.

![Exemplo com dados fictícios dos marcos, da atividade e da seleção de perfis](../plugin/paineis.png)

## Instalação

Use o Orca Desktop 1.4.312 ou posterior com a CLI local disponível. Para consultar os itens de bots já existentes, basta instalar o plugin e escolher um bot. Os marcos estruturados e o gerador usam Python 3.9 ou posterior. A aplicação pelo instalador personalizado atende macOS e Linux.

### Instalar pelo catálogo e cadastrar o primeiro bot no Orca 1.4.313

1. Em **Plugins → Buscar plugins**, escolha **Legion**, de **elourenco** (`elourenco.legion`).
2. Revise o **Acesso total** do worker Node e as permissões `storage:own` e `workspace:read`. Instale e confira se aparece **Ativado**.
3. Se precisar de um bot, abra **Espaços de Trabalho → Bots → + → Novo bot → Mac local**. Informe nome, identidade e agente. O vínculo individual a um projeto é opcional. Clique em **Criar**.

O Orca gerencia a criação de bots e grupos e inicia a primeira conversa antes da instalação dos perfis.

Abra **Legion → Fluxo** no workspace. O painel exibe os bots locais confirmados pelo Orca e pelos cadastros em disco.

### Alternativas e atualizações

Para atualizar pelo catálogo, use **Atualizações** ou as atualizações automáticas do Orca. Revise novos acessos. Para instalar por outra origem, use **Adicionar plugin**.

| Origem | Instalação | Atualização |
| --- | --- | --- |
| Pasta de teste ou ZIP extraído | **Adicionar plugin → De uma pasta**. Selecione a pasta que contém `orca-plugin.json`, um nível acima de `plugin/`. | Instale a nova pasta. O ID local é `local.legion`. |
| URL Git | **Adicionar plugin → De uma URL Git** com `https://github.com/elourenco/legion-orca-bots.git` | Use `orca plugin update elourenco.legion --json` para buscar a nova tag de versão. Um SHA fixo permanece fixo. |

Rascunhos ficam no armazenamento da origem usada. Uma instalação por pasta usa uma chave diferente da versão do catálogo. Para evitar dois painéis, remova a cópia local antes de adotar a do catálogo. Para mudar a origem de uma instalação com o mesmo ID, remova a anterior antes de instalar pela nova origem. Consulte o [gerenciamento de plugins do Orca](https://orca.dev/docs/plugins/overview).

## O que o painel mede

**Fluxo** consulta a CLI local e os cadastros em disco ao reexibir o painel, ao clicar em **Atualizar** e a cada 30 segundos na lista de bots ou com **Auto** ativo. A contagem abrange o inventário local. Confira filtros em **Bots** se a barra do Orca mostrar menos resultados. Para ver a composição de uma sala, consulte **Membros**. A lista de itens e o histórico compartilham a mesma consulta de inventário durante a atualização. Se a leitura de um cadastro falhar, o painel indica inventário parcial e mantém disponíveis os bots confirmados. Se aparecer um erro ou aviso de dados desatualizados, confira a CLI e os cadastros e clique em **Atualizar**.

Selecione um bot para ver os itens em aberto ou encerrados. Por exemplo, na [equipe fictícia da imagem](../plugin/capa.png), o item de sincronização aguarda uma decisão sobre o piloto. Confira em **Marcos** quais revisões da API e do app receberam pareceres, consulte **Atividade** e use **Conversa** para abrir um chat individual. Para itens de grupo, abra **Bots → sala coletiva** e confira **Membros** e **Respostas** antes de responder. No Orca 1.4.313, abrir a sessão de um membro pela CLI pode levar ao chat lateral.

[Diagrama do painel em HTML](painel.html) · [Versão em SVG](assets/painel.svg)

- **Em aberto** dá prioridade inicial a um item que precisa de você. A seleção é por bot local e inclui os itens desse bot em seus chats. Confirme a conversa antes de tomar uma decisão. A CLI não oferece ao plugin uma lista consolidada de membros por grupo.
- **Atividade** mostra até 20 registros de criação e mudança de estado. A barra segue a ordem cronológica e soma intervalos por estado. A lista começa pelo registro mais recente. O cálculo exclui tempo após encerramento e omite a barra se houver horários invertidos ou um único estado. São tempos de calendário, não consumo de modelo nem tempo de CPU.
- **Marcos** usa o [formato do Lead](../skills/legion-orchestrator/painel.md) e o mesmo leitor do visual inline. Até 20 marcos podem ser consultados. Frentes, dependências, decisões e pareceres aparecem quando registrados. A mudança de revisão invalida pareceres anteriores. Resposta humana posterior ao último marco impede exibir esse resumo até uma nova consolidação. Outras mudanças posteriores geram aviso. O painel não determina o aceite.
- **Auto** consulta a lista após o intervalo escolhido em **Configuração**. O histórico é solicitado apenas quando o item ou seu último evento muda, ou na atualização manual. Trocar o bot cancela a consulta anterior. Após falhas, o intervalo dobra até o limite de dois minutos e a última leitura fica sinalizada. Cada processo tem limite de 12 segundos e 8 MiB de saída. A consulta para ao fechar ou ocultar o painel ou sair de **Fluxo**.
- **Encerrados** e a navegação além da primeira página de 50 itens usam atualização manual. Clique em **Atualizar** para voltar à primeira página. Em itens abertos, clique em **Manual** após paginar para também retomar as consultas automáticas. Um sinal `+` após a contagem indica mais resultados.

## Preferências do painel

Em **Configuração**, ative ou pause as consultas automáticas e escolha o intervalo de 30 segundos, 1 minuto ou 2 minutos. O botão **Auto** ou **Manual** no Fluxo usa a mesma preferência. Para **Atividade**, escolha se o histórico começa aberto, recolhido ou aberto somente quando o item não tem marcos.

As preferências são salvas nesta instalação para todos os bots. **Restaurar padrões** mantém o bot selecionado e volta à atualização automática a cada 30 segundos, com a atividade aberta apenas em itens sem marcos.

## Configurar ou atualizar os perfis

1. Em **Equipe**, use **Retomar neste workspace** quando o checkout ativo corresponder a um único rascunho. Se houver apenas um rascunho disponível e o workspace não puder ser confirmado, o painel oferece **Retomar rascunho**. Confira o nome antes de abrir. Você também pode escolher uma equipe na lista ou iniciar uma nova.
2. Escolha **Projeto único** ou **Grupo de projetos**. Informe equipe, pasta que contém os repositórios (absoluta ou iniciada por `~/`), organização e repositório principal. No modo grupo, separe os demais repositórios por vírgula. **Conferir projetos no Orca** procura cada pasta no inventário local e compara o ID do repositório com as origens dos projetos. A lista entra na `SOUL.md` como contexto. As permissões e a composição do grupo são controladas pelo Orca.
3. Escolha **Incluir todos os papéis** para preencher os papéis vazios ou marque **Criar ou vincular** nos desejados. Após informar a equipe, o repositório principal e os demais repositórios do grupo, **Preparar cadastros no Orca** oferece uma identidade para cada papel pendente com a equipe e os repositórios informados. Use **Salvar rascunho** antes de sair do painel. O limite é de 64 equipes e 256 KiB no total. Caminhos equivalentes como `~/Workspace/Atlas` e o caminho absoluto da mesma pasta identificam a mesma equipe. Para liberar espaço, selecione um rascunho, clique em **Excluir rascunho** e confirme o nome e a pasta. A exclusão preserva o grupo, os bots, os perfis instalados e as demais equipes. Se outra janela salvar primeiro, confira a versão mais recente em **Recarregar versão salva**.
4. Com o Lead vinculado, abra **Preparar cadastros no Orca → Preparar pedido ao Lead** para um papel pendente. Revise o pedido, copie para o chat do Lead e confira o cartão de criação do Orca antes de aceitar. O pedido inclui a identidade, o agente, o modelo e o esforço de referência. Se já houver um cartão pendente, confira o resultado no Orca antes de repetir. Para vincular os bots, clique em **Atualizar** e selecione um bot por papel. **Preencher vários papéis** sugere vínculos por nome ou prefixo e skill. Um bot indisponível mantém o ID no rascunho. Se o bot for recriado, selecione o novo cadastro. Em **Bots**, confira os membros do grupo e defina o Lead como respondente padrão.
5. Em **Conferência por papel**, compare agente, modelo e esforço com a referência. Quando a CLI omitir campos, informe o ID ou o nome de catálogo reconhecido e o esforço observados no chat. Selecione o campo de referência para copiar o ID. **Divergente** indica uma diferença conhecida. **Conferir no Orca** indica informação incompleta. **Conforme** cobre os três valores comparados. Confira os totais de acessos confirmados, negados e pendentes por bot. A revisão manual é opcional para gerar o pacote. A revisão é temporária e não altera as configurações dos bots.
6. Clique em **Preparar instalador** e **Salvar legion.pyz**. Antes de salvar, confira a equipe e os repositórios do pacote. Ao trocar de workspace, o painel mantém as edições e avisa se o novo projeto estiver fora desse escopo ou se não puder identificá-lo. O pacote contém os perfis selecionados, os IDs e dados do projeto. Guarde-o em local privado.
7. Para comparar a proposta com os arquivos locais, execute `python3 legion.pyz --extrair revisao-legion` com uma pasta nova. Feche o Orca antes de instalar e execute `python3 legion.pyz`. A prévia identifica a primeira aplicação gerenciada e as atualizações por papel e ID.
8. O Orca já cria uma `SOUL.md` ao cadastrar cada bot. Na escolha dos conflitos, **Enter** preserva os arquivos locais e pode deixar o perfil incompleto. Para substituir arquivos específicos, selecione os números e confirme com `SUBSTITUIR`. Na confirmação final, `APLICAR` grava e verifica os arquivos com backup. **Enter** nessa etapa cancela a aplicação. Confira no resumo quais identidades foram preservadas.
9. Reabra o Orca em uma conversa nova e peça o [diagnóstico do Orchestrator](equipe.md#comece-com-o-orchestrator). Confira permissões e conectores separadamente.

**Atualizar o plugin não aplica perfis.** Para levar novos prompts e skills aos bots, gere outra proposta. Arquivos iguais são ignorados. Só arquivos cujo conteúdo ainda coincide com o último hash gerenciado são candidatos à atualização direta após `APLICAR`. Diferenças de instalações anteriores ou edições locais são preservadas por padrão. Arquivos extras, `bot.json`, modelos, MCPs, conversas e credenciais ficam fora da aplicação. Para configurações adicionais e atualização de skills individuais, continua disponível o [instalador original](instalacao.md).

## Acessos e recuperação

O Orca identifica o plugin como **Acesso total** porque o worker Node roda com os privilégios da conta local. `storage:own` guarda o ID do bot, o modo de atualização e os rascunhos locais por equipe e pasta. `workspace:read` permite consultar metadados de projetos, workspaces e terminais e receber eventos de mudança de foco. Para retomar uma equipe, o worker cruza o ID do workspace ativo com o ID do projeto local e a pasta do checkout principal. O painel recebe a sugestão de rascunho e o resultado da comparação de escopo. O worker lê os cadastros em `~/.orca/bots`, verifica as skills, chama a CLI com `--environment local` e usa o Python para marcos e geração. Não há telemetria externa. O painel não envia mensagens nem altera itens. A abertura de conversa depende de clique.

Para reverter só a interface, use a versão anterior em **Instalados**, quando disponível, ou reinstale uma tag compatível. A desinstalação não desfaz perfis já aplicados.

O instalador registra a equipe e a pasta de cada bot alterado em `~/.orca/legion-managed.json`. Para mudar a equipe ou a pasta, confira os bots listados e digite `REATRIBUIR` antes de `APLICAR`. Em cadastros da versão 1 sem equipe registrada, a primeira alteração exige `VINCULAR`. Enter cancela. A verificação acontece no instalador mesmo se o rascunho tiver sido excluído.

Na primeira gravação, o registro passa à versão 2 e preserva os hashes antigos. Use o instalador atualizado para mudanças posteriores. Instaladores anteriores recusam o novo formato. O backup contém o estado anterior. Para reverter a migração, restaure os arquivos e o registro em conjunto depois de conferir se houve alterações posteriores.

O instalador personalizado usa trava entre instalações e verifica arquivos e cadastros novamente após a prévia. O backup e os destinos precisam compartilhar o mesmo sistema de arquivos, com suporte a hard links. Antes da gravação, o instalador informa a pasta `~/.orca/legion-backup-…`. Em erro tratado, tenta reverter o que gravou sem sobrescrever uma nova edição. Uma interrupção abrupta entre mover e publicar um arquivo pode deixar o destino ausente. Nesse caso, mantenha o Orca fechado.

1. Leia `mudancas.json` no backup. Compare os hashes de antes e depois com os arquivos atuais. Preserve qualquer nova edição.
2. Confira `bots/` e `deslocados/aplicacao/bots/` no backup. O segundo pode conter uma gravação concorrente mais recente. Restaure os arquivos afetados nas pastas correspondentes em `~/.orca/bots/`. Remova arquivos criados apenas se o hash ainda corresponder à instalação revertida.
3. Reconcilie `~/.orca/legion-managed.json` com `estado-anterior.json` do backup. Preserve atualizações posteriores de outras equipes. Sem registro anterior, retire somente os registros da instalação revertida. Repita a prévia para conferir o resultado antes de reabrir o Orca.

## Publicar no catálogo comunitário

O [catálogo comunitário](https://github.com/stablyai/orca-community-plugins) é gerado pelo Orca. O nome do proprietário do repositório define o publicador. A inclusão dá visibilidade na busca da comunidade. O selo oficial e a posição em **Popular** são independentes.

1. Mantenha o repositório público, com `orca-plugin.json` na raiz, `id` estável `legion`, [licença MIT](../LICENSE), créditos das [skills](../skills/NOTICE.md), ícone, capa e imagens sem dados privados. Mantenha ZIPs, arquivos `.pyz`, binários executáveis e links simbólicos fora da árvore publicada.
2. Siga o [fluxo de versão](publicacao.md). Confira `orca plugin validate . --json`, `orca plugin inspect . --json` e, no commit definitivo, `orca plugin release-entry . --json`. A CI publica a tag `vX.Y.Z` do merge com a mesma versão do manifesto. A primeira tag com o manifesto é `v0.1.12`.
3. Quando decidir tornar o plugin descobrível, adicione uma vez o tópico `orca-plugin` em **GitHub → About → Topics**. Pela CLI, use `gh repo edit elourenco/legion-orca-bots --add-topic orca-plugin`. Esse comando altera os metadados públicos do repositório.
4. Acompanhe o [status da listagem do Legion](https://orca.dev/plugins/elourenco/legion-orca-bots) e consulte as [regras de inclusão](https://orca.dev/plugins/add). Após a indexação, atualize a lista em **Configurações → Plugins** e pesquise **Legion**. Se a fonte comunitária estiver ausente, adicione `https://github.com/stablyai/orca-community-plugins.git` com ref `main` em [Fontes de catálogo](https://orca.dev/docs/plugins/catalogs).
5. Para cada atualização, publique uma nova tag com versão correspondente. O catálogo fixa o commit e o hash da primeira versão listada. Nunca mova uma tag para corrigir um pacote publicado. Para corrigir uma regressão, publique o próximo patch.

## Decisões de produto

O [Bot Kanban Board](https://orca.dev/plugins/guilatrova/bot-kanban-board) e o [Regia](https://orca.dev/plugins/cryptosecco/orca-regia-plugin) destacam filas e decisões. No Legion, a decisão abre o chat de origem e a revisão distingue os pareceres ainda válidos. O [pstack](https://orca.dev/plugins/posaune0423/pstack-orca) facilita a adoção de perfis e o [Ensemble](https://orca.dev/plugins/duegin/orca-ensemble) mostra o trabalho de uma equipe. Aqui os perfis usam os mesmos arquivos do pacote portátil e o histórico vem dos itens do próprio Orca.
