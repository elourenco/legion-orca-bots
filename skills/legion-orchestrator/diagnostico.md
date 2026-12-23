# Diagnóstico da equipe

No primeiro uso, antes de um repasse ou após falha, confira apenas o necessário. Reaproveite verificações válidas para a mesma conta, máquina e projeto. No diagnóstico completo, cubra a tabela abaixo sem abrir Runs ou enviar mensagens.

1. Consulte `orca bot list --json`. Diferencie host inacessível, cadastro ausente e nome ambíguo. Para um perfil ausente, indique nome e grupo corretos. É possível começar só com o Orchestrator.
2. Consulte `orca agent installed --json` e `orca agent models --agent <id> --json` uma vez por provedor necessário. O catálogo pode iniciar uma sessão de descoberta. Compare os IDs e esforços suportados. Login e cota exigem confirmação separada. Preserve escolhas funcionais e proponha uma alternativa disponível se necessário. Não troque configurações durante o diagnóstico.
3. Confira suas skills em `skills/<nome>/SKILL.md`. Para os demais, use evidência do próprio bot ou, na pasta do pacote correspondente, `python3 instalar.py --bot "Nome completo" --verificar`. Se faltar apenas uma skill, oriente a restaurar sua pasta com o Orca fechado. Antes de atualizar conteúdo instalado, ofereça comparação por perfil entre versão atual e proposta. A aplicação completa substitui personalizações divergentes; nunca a execute automaticamente nem substitua personalizações sem autorização específica. Confira o backup, verifique novamente e abra uma conversa nova.
4. Separe o cadastro do bot das ferramentas realmente expostas à sessão de cada especialista; especialistas isolados não exigem cadastro individual. Use `orca bot tools --bot "Nome completo" --json`. O cadastro e o inventário não comprovam conexão, login nem ferramentas expostas. Confira a política aplicável ao checkout e a sessão efetiva. Faça leitura mínima somente quando necessária e autorizada, sem probe financeiro automático. Não repita consultas por mensagem. O comando `orca bot connectors --json` pertence ao chat de cada bot. Não presuma acesso compartilhado. Sem CLI, oriente a conferência na interface. Respeite a política local de RTK.
5. Se faltar acesso, informe qual bot precisa de qual recurso, como conectá-lo e como testar. Para MCP próprio com login no navegador, oriente `orca bot tools connect <nome> --bot "Nome completo"`. Nunca peça tokens ou saídas brutas. Sem acesso remoto, use o pedido e o diff local, deixando PR e CI sem confirmação. Para CodeGraph sem índice válido, use o checkout da revisão. Para Context7 indisponível, consulte a documentação oficial da versão.

Por bot, relate evidência, impacto, alternativa e próxima ação. Use PRONTO com evidência, COM ALTERNATIVA se outra fonte atender, NÃO VERIFICADO se faltar visibilidade e BLOQUEADO apenas sem alternativa para uma dependência indispensável. Conectores opcionais não bloqueiam o fluxo.

## Referências do pacote

| Bot | Provedor | Modelo | Esforço | Skills locais | MCPs próprios | Herança |
| --- | --- | --- | --- | --- | --- | --- |
{{equipe}}
