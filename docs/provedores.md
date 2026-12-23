# Provedores dos especialistas

Os especialistas rodam como workers nativos do Orca. O Legion não guarda, não pede e não repassa chave de API: cada worker usa a conta que o Orca já tem configurada para o agente do perfil.

## Como um especialista começa

1. O coordenador fixa a etapa e monta o briefing: regras de acesso, tarefa, SOUL, skills selecionadas e os arquivos autorizados do perfil.
2. O briefing vira a especificação de uma Task do Orca (`orchestration task-create --spec-file`). A primeira linha identifica a tentativa do Legion.
3. O Legion inicia o worker com `orchestration worker-start --agent <agente> --model <modelo> --effort <esforço> --worktree path:<checkout> --item <n>`. O Orca abre o agente na worktree certa e vincula o worker ao item do bot.
4. O worker termina com `worker_done`. O Legion lê o desfecho e o resumo na caixa da Run e, no planejamento, os documentos `plano.md` e `especificacao.md` gravados no contexto da tentativa.

O perfil aceita qualquer agente que o Orca saiba iniciar: o editor lista primeiro os agentes instalados neste computador (`orca agent installed`) e o id vai direto para `--agent`. Um bot orquestrador também pode usar qualquer um deles.

| Agente do perfil | Agente no Orca | Modelo no perfil |
| --- | --- | --- |
| Claude | `claude` | Obrigatório |
| Codex | `codex` | Obrigatório |
| Antigravity | `antigravity` | Obrigatório |
| Grok, OpenCode, Copilot, Cursor e os demais | o id do Orca (`grok`, `opencode`, `copilot`…) | Opcional: sem modelo, vale o padrão do agente no Orca |

Cada worker usa a conta selecionada no Orca para o agente. Para trocar a conta, use `orca account list` e `orca account select`, ou as configurações de contas do Orca. O modelo e o esforço vêm do perfil. Os níveis de esforço conhecidos são conferidos para Claude, Codex e Antigravity; nos outros agentes, o Orca decide. Um modelo que o agente não conhece faz o `worker-start` falhar com a mensagem do Orca, e a etapa fica como falha para nova tentativa.

## Acesso e limites

- **Leitura ou escrita**: o briefing diz se a etapa é somente leitura ou quais caminhos podem ser alterados. A escrita só acontece em etapas de escrita, depois da aprovação do plano. Commit, push e publicação continuam com o Legion e com a sua aprovação.
- **Permissões do agente**: o worker segue a configuração do Orca para novos agentes. Quando o agente pede uma permissão, o Fluxo mostra que o Orca aguarda sua resposta na sessão.
- **MCPs**: o briefing autoriza só os MCPs marcados no perfil, em leitura, e proíbe os demais, inclusive os herdados. Para vínculos HTTP identificados, o briefing só inclui as ferramentas selecionadas para o projeto após conferir o servidor no catálogo local. Nomes legados mantêm o escopo do perfil. O Legion não conecta servidores ao worker: o worker usa o que o Orca entrega ao agente dele. Se faltar um MCP de que a etapa depende, ele informa o bloqueio. A restrição é uma instrução do briefing, não um bloqueio técnico.
- **Tempo máximo**: o Legion pede ao Orca que pare o worker que passa do tempo máximo da etapa.
- **Orientações**: mensagens entre especialistas e do responsável chegam ao worker por `orchestration send` no mesmo despacho.

## Diagnóstico

Em **Equipe → Diagnóstico**, o Legion confere o perfil: agente, modelo, esforço, SOUL, skills e arquivos autorizados. A conta e o acesso ao modelo são conferidos pelo Orca no início do worker.

## Testes

```sh
node --test scripts/providers.test.mjs scripts/coordinator.test.mjs
```

Os testes conferem o briefing, a ausência de chave, a leitura do `worker_done` do despacho certo, os documentos do planejamento e o início pelo `worker-start` com o agente do perfil. Eles usam um Orca simulado e não comprovam acesso ao modelo numa conta real.
