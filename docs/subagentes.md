# Operação do Legion por domínio

Um cadastro local coordena as demandas de um domínio. **Equipe → Perfis e acessos** reúne o orquestrador e os especialistas. Um perfil salvo é uma definição reutilizável. Um despacho é uma tentativa específica de uma etapa em uma sessão independente.

## Primeira entrega

1. Em **Equipe**, crie um domínio com a pasta que contém os checkouts e um nome de repositório por linha. O primeiro será o principal. Sem bot vinculado, já é possível criar perfis, editar as rotas e simular uma demanda.
2. Configure os [perfis](perfis.md). Os especialistas usam as contas do Orca e, em leitura, só os MCPs marcados no perfil. [Provedores](provedores.md)
3. Em **Ativação**, vincule um único bot local, confira a prévia e [instale o coordenador](instalacao-dominio.md). A instalação inicial da identidade usa o pacote offline. Ajustes de especialistas e rotas ficam no banco do domínio e valem para próximas execuções. A identidade e as ferramentas nativas do bot continuam sob controle do Orca.
4. Em **Fluxo → Nova entrega**, selecione os repositórios, descreva o objetivo, o risco e os critérios de aceite e confira a simulação. Comece por uma consulta sem escrita. Uma solicitação salva tem estado **A iniciar**. Escolha enviar o aviso ao salvar ou use **Avisar o Legion** depois. Se o host não expuser uma sessão compatível, abra o chat do bot no Orca e encaminhe o comando mostrado em **Escopo e aceite**. Uma resposta incerta exige conferir o chat antes de tentar novamente.
5. O Legion associa o item da conversa e cria uma Run. Ele recebe os resultados, interpreta os pareceres e atualiza os marcos. Uma aprovação vale para a revisão exibida. O desenho de rotas permite uma aprovação do plano e uma revisão separada do conteúdo que será gravado. Commit, envio, PR, publicação, ações em issues e comunicação externa dependem de autorização própria.
6. Em **Resumo**, selecione uma etapa. Em **Grafo**, abra o responsável ou as dependências. **Atividade** apresenta tentativas, duração e consumo observado. **Evidências** compara pareceres e exporta relatórios. Abra a versão ampliada pelo menu **+ → Legion · Visão ampliada** em um workspace. O documento sem título usa o mesmo banco e pode ser fechado sem salvar.
7. Na barra inferior, o Legion resume o domínio identificado pelo workspace ou a visão global, quando ambíguo. Clique para acessar as decisões. Em salas coletivas sem painel, volte ao bot individual ou a um projeto. O [cartão no chat](mcp-app.md) é opcional e requer o servidor local vinculado ao bot e suporte do cliente.

## Contratos de execução

| Fonte | Responsabilidade |
| --- | --- |
| Orca | Bot, chat, item, Run, Task, Dispatch, terminal e recibos |
| Legion | Versões dos perfis e rotas, escopo aprovado, coordenação, reservas de recursos, evidências e correlação |
| Provedor | Sessão de inferência, resultado e contadores disponibilizados |
| Usuário | Aprovar o plano e a publicação, responder permissões dos workers no Orca e controlar ações externas |

A [skill do coordenador](../skills/legion-orchestrator/subagentes.md) especifica os argumentos e os comandos. Ela roda no contexto do próprio bot, via Node com `node:sqlite`. O painel não abre a caixa de mensagens do coordenador, não usa sua identidade para aceitar permissões e não usa texto do modelo como aprovação. Um cartão pode solicitar uma ação. A autorização que libera trabalho fica registrada no painel com ID da decisão, origem, escopo e revisão.

Para cada execução, o coordenador fixa a configuração e resolve as etapas prontas pela [rota](rotas.md). Respeita limite do host, domínio, rota, perfil e recursos exclusivos. Uma aprovação não precisa bloquear uma frente independente. Um único escritor detém a reserva do checkout. QA e Reviewer produzem pareceres separados. O conjunto de revisões é composto pelo HEAD e pela impressão digital de cada checkout, incluindo alterações locais e arquivos não rastreados elegíveis. Uma correção invalida a revisão anterior e os pareceres dependentes. Para conduzir uma entrega, o orquestrador usa uma chamada por despertar, `continue`: ela colhe o que terminou, fixa a revisão, inicia o que está pronto e responde só com o que pede julgamento. Cada verificador assina o próprio parecer, então o resultado não depende de o orquestrador interpretar o relato.

Cada especialista é um worker nativo do Orca iniciado com `orchestration worker-start --agent`, na worktree da etapa e vinculado ao item do bot. O briefing vai na especificação da Task. Uma skill com mais de 8 KiB vai em um arquivo à parte, e o briefing leva só a descrição e o endereço, para sobrar espaço para o código. O Legion confere Run, Task e Dispatch e lê o desfecho no `worker_done`. Um despacho registrado não prova que o processo encerrou: o Legion espera o Orca confirmar o fim. Especialistas só trocam orientações na mesma Run, com destino autorizado e limites por par. O recebimento na caixa não prova que a orientação foi lida.

Uma entrega multi-repositório expande as tarefas de execução e os pareceres por checkout. Projetos diferentes andam em paralelo, até o limite de sessões da rota, da equipe e do computador. Cada projeto mantém um escritor por vez, e a integração espera todos. Quando um projeto depende de outro, o plano propõe a ordem em `routeAdjustments.sequence` e a pessoa a aprova junto com o plano. Cada etapa de revisão usa os arquivos de texto autorizados em uma cópia privada cuja impressão digital corresponde ao congelamento. A coleta exclui caminhos privados, arquivos ignorados e formatos incompatíveis. A revisão recusa um inventário acima de 20 mil caminhos elegíveis ou 128 MiB de texto. A ferramenta local limita cada arquivo a 64 KiB. MCPs externos complementam o contexto e precisam de escopo próprio. Uma consulta externa sem referência de revisão não comprova o conteúdo do checkout.

## Paridade com a versão anterior

| Antes | Agora |
| --- | --- |
| Oito cadastros por grupo | Um bot vinculado e sete perfis versionados, mais os personalizados |
| Itens, marcos e decisões nativos | Consulta preservada em **Itens dos bots locais**, decisões de novas demandas no Fluxo |
| Rascunhos de equipe | Importação em **Equipe → Migração**, revisões e rascunhos por domínio |
| Instalação de vários perfis | Ativação inicial de um orquestrador, com prévia, verificação e backup |
| Cinco rotas calculadas em Python | Cinco modelos declarativos, editor e testes de equivalência com o roteador de referência |
| Ferramentas nativas por bot | Workers nativos do Orca com as contas e os MCPs configurados nele |
| Mensagens na sala coletiva | Conversa individual, cartão opcional, caixa por despacho e evidências por revisão |

## Estado e recuperação

O Legion mantém `~/.orca/legion/state.sqlite` em pasta privada, com WAL, transações locais curtas e histórico de revisões. Não abra ou edite tabelas privadas do Orca. O banco e os relatórios podem conter nomes de projetos, textos de tarefas e informações internas. Não inclua segredos nesses campos. Mantenha o banco e os backups sob proteção do usuário local. Processos com acesso integral à mesma conta são parte da fronteira de confiança.

- **Concorrência**. Cada ação usa um identificador e a versão esperada. Após conflito, recarregue o estado. Duas aprovações da mesma decisão não geram dois despachos.
- **Pausa**. Bloqueia novas partidas. O trabalho já iniciado pode terminar. Para parar uma etapa, peça o cancelamento e confira o resultado no contexto do coordenador.
- **Falha antes do despacho**. Consulte o recibo de criação e as tarefas da mesma Run. Reconcilie a tentativa original. Uma operação com resultado desconhecido não deve ser repetida automaticamente.
- **Falha durante a escrita**. Preserve a pasta de recuperação, a intenção e os hashes. Compare os destinos publicados, as pré-imagens e o recibo. Não libere o checkout se o processo estiver ativo ou a situação for ambígua.
- **Configuração**. Revisar uma versão anterior e restaurá-la cria outra revisão. As próximas execuções usarão essa versão. Para uma cópia externa do banco, utilize o mecanismo de backup do SQLite ou pare todos os clientes antes de copiar o conjunto de arquivos, incluindo WAL. O histórico local não substitui uma cópia externa.
- **Reversão**. Desativar o plugin interrompe sua interface. Encerre as sessões antes de reverter a instalação. O pacote anterior não lê o novo banco. Para desfazer a ativação do bot, restaure apenas os arquivos e registros gerenciados conforme o backup do instalador, conferindo edições posteriores. Uma restauração de configuração não reverte código produzido nos projetos.

## Testes reproduzíveis

```sh
node --test scripts/*.test.mjs
python3 scripts/testar-plugin.py
python3 scripts/testar-painel.py
orca plugin validate . --json
orca plugin check . --json
node scripts/testar-interface.mjs
node scripts/testar-setup.mjs
node scripts/testar-tempo-real.mjs
node scripts/testar-graph.mjs
```

`testar-tempo-real.mjs` mantém o painel aberto enquanto outro processo grava pelo coordenador, como o bot faz. Ele mede quanto tempo o pedido, a pergunta e o plano levam para aparecer e se aprovar, pausar e cancelar avisam o chat.

O teste da interface usa o Playwright e o Chromium instalados localmente, um host simulado e SQLite descartável. No teste do coordenador, o Orca é simulado. Esses testes não confirmam acesso ao modelo numa conta real, ferramentas externas de um projeto nem aprovação humana no chat de produção.

Não atribua um valor zero a métricas indisponíveis. Compare execuções com mesma revisão, entradas, modelos e critérios, separando espera por aprovação de execução efetiva. A versão anterior não registra toda a telemetria de sessão. Só confronte valores observáveis nos dois lados.
