# Perfis, skills e integrações

Em **Equipe**, abra um domínio para editar o orquestrador e os subagentes. A aba **Perfis** mostra a equipe como na montagem, com o orquestrador no centro. Toque em um perfil para abrir o editor nas abas **Modelo**, **Instruções**, **Skills**, **MCP**, **Permissões** e **Histórico**. Em **Modelo**, a lista acompanha o agente escolhido: o Legion consulta o Orca, marca o modelo padrão e oferece só os esforços que o modelo aceita. Sem resposta do Orca, escolha um modelo já usado na equipe ou digite o identificador em **Outro modelo**. Os perfis de referência partem do pacote Legion, com a SOUL.md renderizada para o domínio. Use **Novo perfil** para partir do zero, escolher um modelo ou duplicar um perfil. A cópia preserva instruções e preferências de execução. Skills, MCPs, ferramentas, rede, escrita, caminhos, comandos, comunicação e memória começam sem concessões.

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
