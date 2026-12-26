# Perfis, skills e integrações

Em **Equipe**, abra um domínio para editar o orquestrador e os subagentes. A aba **Perfis** mostra a equipe como na montagem, com o orquestrador no centro. Toque em um perfil para abrir o editor nas abas **Modelo**, **Instruções**, **Skills**, **MCP**, **Permissões** e **Histórico**. Em **Modelo**, a lista acompanha o agente escolhido: o Legion consulta o Orca, marca o modelo padrão e oferece só os esforços que o modelo aceita. Sem resposta do Orca, escolha um modelo já usado na equipe ou digite o identificador em **Outro modelo**. Os perfis de referência partem do pacote Legion, com a SOUL.md renderizada para o domínio. Use **Novo perfil** para partir do zero, escolher um modelo ou duplicar um perfil. A cópia preserva instruções e preferências de execução. Skills, MCPs, ferramentas, rede, escrita, caminhos, comandos, comunicação e memória começam sem concessões.

O idioma da documentação, dos comentários e dos PRs é o que você definir nas **Instruções** do perfil ou nas regras do projeto, como AGENTS.md ou CONTRIBUTING. Sem definição, os especialistas seguem o idioma dos arquivos existentes.

- **Salvar rascunho** guarda a edição sem alterar a versão em uso.
- **Salvar perfil** publica a versão no domínio. Use a chave **Ativo** no cabeçalho do perfil para habilitar ou desabilitar um subagente. O orquestrador permanece ativo.
- **Testar configuração** valida os campos e consulta o diagnóstico de capacidade. A ação não inicia uma sessão de modelo.
- **Histórico** compara revisões campo a campo. **Restaurar em rascunho** carrega a versão anterior no editor e requer um novo salvamento para publicá-la.
- **Exportar perfil** baixa uma configuração portátil desativada, sem instruções, caminhos, regras de comunicação ou concessões. Revise os campos de identidade e execução antes de compartilhar.

Em **Biblioteca**, consulte o Markdown local como texto, filtre por integridade ou perfil e confira quais perfis referenciam a skill. Para trazer uma versão do seu computador, use **Importar Markdown**, informe o identificador, escolha um arquivo ou cole o conteúdo e selecione **Comparar versão**. **Ativar versão revisada** salva o override do domínio. Perfis que já referenciam aquela skill passam a usar o conteúdo aprovado.

A lista de **MCP** mostra o que existe neste computador, com a origem: **Cadastrado no Orca**, **Configurado no agente do bot** ou **Próprio do bot**. Os dois últimos aparecem depois que o Orca responde, em cerca de 30 segundos. No orquestrador, a linha também diz se o MCP chega ao bot. Um MCP marcado que não aparece mais fica como **Não encontrado no Orca**. Falha de leitura aparece como aviso, e não como lista vazia.

Em **Integrações**, **Testar** depende do perfil: no orquestrador, consulta os MCPs que o Orca entrega ao bot; nos especialistas, verifica a [política local](politica-mcp.md) para o perfil e o checkout. Confirme o acesso com uma leitura no chat. Nos especialistas, a seleção em **Perfis → MCP** é a autorização: o briefing permite consultar só os MCPs marcados, em leitura, e proíbe os demais. O Legion não conecta servidores aos workers. Se o Orca não entregar um MCP que a etapa exige, o especialista informa o bloqueio.

## Conectar um MCP ao orquestrador

1. Cadastre o servidor no Orca. `orca mcp list` mostra os que o Legion lista como **Cadastrado no Orca**.
2. Libere o acesso ao bot. Na página do bot no Orca, permita os MCPs deste computador (a permissão começa desligada e só uma pessoa pode ligá-la). Outra opção é dar o servidor só ao bot com `orca bot tools add <url ou comando> --name <nome> --bot 'Nome do bot'` e, se ele pedir login, `orca bot tools connect <nome> --bot 'Nome do bot'`.
3. Em **Perfis → Orquestrador → MCP**, marque o servidor e salve o perfil.
4. Em **Integrações**, escolha o orquestrador e use **Testar**. O Orca testa os servidores antes de responder, o que pode levar 30 segundos.
5. No chat do bot, peça uma leitura simples para confirmar.

Para chamados do Jira, o caminho mais curto é conectar o Jira nas integrações do Orca. O orquestrador lê o chamado por `orca jira issue`, sem MCP. `orca jira connection` mostra as conexões salvas. Sem nenhum acesso, cole o texto do chamado no chat: a entrega começa do mesmo jeito.

## Sugestões de skills por projeto

Em **Equipe → Fontes**, você pode trocar as sugestões por papel pelas sugestões com evidência do projeto e consultar uma biblioteca externa. [Fontes de skills](fontes.md)

Em **Equipe → Perfis e acessos**, abra um especialista e abra a aba **Skills**. Escolha **Projeto das skills**. O editor identifica a stack no checkout registrado e combina esses sinais com o papel e a biblioteca do domínio. O seletor de projeto também atualiza as sugestões de MCPs do mesmo perfil.

- **Sugestões de skills** mostra primeiro as tecnologias relevantes. A indicação **Papel** identifica uma recomendação geral. A análise não edita o perfil nem instala dependências.
- Marque uma skill para adicioná-la somente ao projeto em foco. **Outras skills para este projeto** permite escolher uma entrada disponível fora das sugestões. Desmarcar uma escolha local preserva os outros projetos.
- **Skills de todos os projetos** mantém as seleções anteriores do perfil. Uma skill compartilhada continua ativa mesmo quando a stack local não motiva uma sugestão. Para restringir uma skill compartilhada, retire-a da lista geral e selecione-a nos projetos desejados antes de salvar.
- **Salvar rascunho** preserva a revisão em uso. **Salvar perfil** publica as escolhas. O contexto da próxima etapa combina as skills gerais com as do projeto despachado, sem duplicatas, até 40 skills e dentro do limite de contexto do provedor. Nenhuma seleção concede ferramentas ou altera permissões.

Por exemplo, QA pode adicionar `detox-skill` ao app com Detox. Em um projeto web, o painel sugere `webapp-testing`. Skills importadas podem aparecer pela combinação de nome, descrição, stack e papel. Para perfis personalizados, uma skill de papel como `legion-reviewer` indica a especialidade de referência.

A detecção ocorre localmente ao abrir a seção e o resultado é reutilizado no editor. **Atualizar stack** refaz a consulta. O detector lê manifestos e nomes de arquivos, sem executar scripts ou seguir links simbólicos. Em monorepos, os sinais são agregados por projeto registrado. A busca alcança quatro níveis, até 128 diretórios, 4.096 entradas e 96 manifestos, com limite de 128 KiB por `package.json`. Uma análise parcial ou indisponível mantém a seleção manual e as sugestões por papel.

A leitura de equipes anteriores não exige migração. Os vínculos adicionais usam a identidade do projeto. Um projeto diferente com o mesmo alias não herda as escolhas. Após salvar uma seleção específica, a revisão usa o formato `legion-project-skills-v1`. Atualize painel e coordenador juntos. Para voltar ao leitor anterior, preserve um backup consistente e remova as seleções específicas também dos rascunhos ou restaure uma revisão compatível após conferir mudanças posteriores. O histórico com o novo formato requer o leitor atualizado.

## Integrações

Novas equipes começam sem MCPs externos. Em **Perfis → MCP**, escolha o perfil, confira a origem e marque a integração. Use **Salvar perfil** para publicar. **Atualizar catálogo** mantém as edições pendentes. Em **Integrações**, consulte a matriz e teste a integração no projeto selecionado. A consulta do Orca usa o host local e pode ser reutilizada por 30 segundos.

- **Orca HTTP** identifica o servidor por ID e transporte. Em um perfil especialista, marque o servidor, escolha o projeto e use **Listar ferramentas de leitura**. Marque explicitamente as ferramentas retornadas e salve o perfil ou rascunho. Cada projeto mantém sua própria seleção; um vínculo sem ferramentas selecionadas não concede acesso. Desmarcar a última ferramenta remove a concessão daquele projeto. A listagem não comprova execução operacional. Credenciais e configuração do servidor permanecem no Orca. O bot do Orchestrator continua usando as ferramentas configuradas no próprio Orca. O painel não oferece consultas ao Asaas. Controle os acessos efetivos no Orca.
- **Política local** identifica um servidor stdio permitido para o perfil. O diagnóstico local valida o checkout e as ferramentas. Essa configuração não conecta servidores ao worker nativo. Configure a [política de leitura](politica-mcp.md) e selecione essa origem para testar a política. **Operacional** exige uma prova de leitura bem-sucedida.
- **Legado** preserva vínculos anteriores por nome. Se precisar trocar de origem, desmarque o vínculo anterior e selecione o servidor correto. Um servidor homônimo não substitui um vínculo por ID.
- **Rascunho antigo** conserva as preferências de criação ainda não publicadas. Ao selecionar um servidor HTTP identificado no setup, escolha as ferramentas por projeto na aba MCP para incluí-las no briefing.

Uma falha na consulta mantém o último catálogo como desatualizado. Você pode remover vínculos e editar campos independentes. Para adicionar uma origem do Orca, aguarde uma consulta válida. O salvamento verifica a identidade novamente.

Use **Instruções → Comparar com a versão em uso · Legion** para conferir o SOUL do perfil antes de incorporar mudanças. A atualização não substitui instruções personalizadas. A integração do [cartão no chat](mcp-app.md) permanece separada.

### Sugestões por capacidade

Em **Perfis → MCP**, escolha um especialista e o **Projeto das sugestões**. As sugestões aparecem automaticamente a partir do papel, das skills e do catálogo local. **Indício pelo nome** identifica uma correspondência provável. O painel não marca servidores, não edita rascunhos e não grava permissões ao sugerir.

Para incluir servidores com nomes internos ou conferir um indício, use **Analisar ferramentas HTTP**. O painel lista os metadados de leitura dos servidores elegíveis para aquele perfil e projeto, com até duas listagens em paralelo por análise. Não executa consultas de negócio. Os nomes e as descrições das ferramentas substituem os indícios do nome do servidor. Uma falha isolada permite tentar novamente. Use **Atualizar catálogo** para descartar listagens anteriores.

**Ver** leva à seleção manual do servidor. Confira a operação e seu escopo antes de marcar a ferramenta. A análise usa palavras em português e inglês e pode deixar uma integração de fora ou sugerir uma correspondência imprecisa. A seleção manual continua disponível. Uma sugestão de política stdio considera apenas o nome e o perfil elegível. O diagnóstico local verifica o checkout.

| Especialista | Capacidades iniciais |
|---|---|
| Researcher | Demandas, código, documentação, observabilidade e métricas |
| Product Designer | Design, interfaces e métricas |
| Planner | Documentação, código, demandas e design |
| Developer | Código, documentação, PRs e CI, demandas, observabilidade e testes |
| Technical Writer | Documentação, código, PRs e CI |
| QA Engineer | Testes, observabilidade, PRs e CI e demandas |
| Reviewer | PRs e CI, código, observabilidade e documentação |

As skills reconhecidas podem acrescentar capacidades. Perfis personalizados sem papel ou skill reconhecida recebem todas as categorias. Sem correspondência, o painel indica fontes alternativas. As ferramentas do Orchestrator continuam sob gestão do Orca.
