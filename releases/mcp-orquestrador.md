## Setup ajustado ao computador e MCPs que existem de verdade

O setup montava a mesma equipe para todo mundo. Quem tinha só o Claude terminava com "8 perfis prontos", embora cinco dependessem do Codex ou do Antigravity. Os MCPs sugeridos vinham marcados mesmo sem existir, e os da pessoa apareciam travados.

- **Agentes**: na equipe nova, o perfil cujo agente não está instalado passa a usar um agente instalado. O Resumo mostra quem mudou. A conclusão só diz que os perfis estão prontos depois de conferir agentes e modelos.
- **MCPs na montagem**: a lista mostra o que existe no Orca, no agente do bot e no próprio bot. Só os sugeridos que existem vêm marcados, e qualquer um pode ser escolhido. Falha de leitura aparece como falha.
- **Especialistas**: o briefing autoriza os MCPs marcados no perfil, em leitura, e proíbe os demais.
- **Bot em uso**: um bot com instruções próprias não é mais escolhido sozinho. O setup recomenda criar um para o Legion.
- **Ativação**: editar um perfil não pede mais para ativar o orquestrador de novo. Só mudar as instruções dele ou a skill pede.

## MCPs do orquestrador: do painel ao chat

Marcar um MCP no perfil do orquestrador só registrava a escolha no Legion, e o teste do painel consultava uma política que o chat não usa. O bot podia responder que o Jira não estava conectado sem que o painel mostrasse o motivo.

- Em **Equipe → Integrações**, **Testar** no orquestrador consulta o que o Orca entrega ao bot e informa o que falta: liberar o MCP, entrar na conta ou corrigir o servidor.
- **Testar configuração** lista os MCPs do orquestrador sem acesso confirmado.
- O orquestrador lê chamados do Jira pela conexão nativa do Orca (`orca jira`). Sem acesso, ele pede o texto do chamado e segue com a entrega.

O Legion não altera permissões do bot. O passo a passo está em **docs/perfis.md**, seção **Conectar um MCP ao orquestrador**.

### Como atualizar

Atualize o plugin, reative o orquestrador em **Equipe → Ativação** e abra uma conversa nova para carregar as instruções. Equipes salvas não são alteradas: abra a equipe para trocar agentes ausentes ou marcar seus MCPs.
