# Perfis, skills e integrações

Em **Equipe**, abra um domínio para editar o orquestrador e os subagentes. A aba **Perfis** mostra a equipe como na montagem, com o orquestrador no centro. Toque em um perfil para abrir o editor nas abas **Modelo**, **Instruções**, **Skills**, **MCP**, **Permissões** e **Histórico**. Em **Modelo**, a lista acompanha o agente escolhido: o Legion consulta o Orca, marca o modelo padrão e oferece só os esforços que o modelo aceita. Sem resposta do Orca, escolha um modelo já usado na equipe ou digite o identificador em **Outro modelo**. Os perfis de referência partem do pacote Legion, com a SOUL.md renderizada para o domínio. Use **Novo perfil** para partir do zero, escolher um modelo ou duplicar um perfil. A cópia preserva instruções e preferências de execução. Skills, MCPs, ferramentas, rede, escrita, caminhos, comandos, comunicação e memória começam sem concessões.

- **Salvar rascunho** guarda a edição sem alterar a versão em uso.
- **Salvar perfil** publica a versão no domínio. Use a chave **Ativo** no cabeçalho do perfil para habilitar ou desabilitar um subagente. O orquestrador permanece ativo.
- **Testar configuração** valida os campos e consulta o diagnóstico de capacidade. A ação não inicia uma sessão de modelo.
- **Histórico** compara revisões campo a campo. **Restaurar em rascunho** carrega a versão anterior no editor e requer um novo salvamento para publicá-la.
- **Exportar perfil** baixa uma configuração portátil desativada, sem instruções, caminhos, regras de comunicação ou concessões. Revise os campos de identidade e execução antes de compartilhar.

Em **Biblioteca**, consulte o Markdown local como texto, filtre por integridade ou perfil e confira quais perfis referenciam a skill. Para trazer uma versão do seu computador, use **Importar Markdown**, informe o identificador, escolha um arquivo ou cole o conteúdo e selecione **Comparar versão**. **Ativar versão revisada** salva o override do domínio. Perfis que já referenciam aquela skill passam a usar o conteúdo aprovado.

Em **Integrações**, consulte a matriz de vínculos MCP. **Disponível** indica presença no catálogo. **Operacional** depende do resultado da verificação para o perfil selecionado. Configure os vínculos em **Perfis → (perfil) → MCP**. GitHub permanece em leitura. Confira o diagnóstico para saber se o agente escolhido consegue aplicar as permissões durante a execução.
