# Cartão Legion no chat

O cartão mostra as etapas da execução, plano, decisões, evidências, diagnóstico e consumo observado. Expanda os detalhes, filtre por pendências ou use tela cheia quando o host oferecer esse modo. O retorno textual acompanha toda consulta da ferramenta.

## Ativar no bot

No painel do domínio, copie o comando de integração para o Orchestrator. Confira o bot e o caminho absoluto da instalação ativa antes de executar. Esta configuração fica no bot selecionado. O usuário decide quando executá-la.

```sh
orca bot tools add 'node "/caminho absoluto/plugin/chat.mjs" --stdio' --name legion --bot 'Nome exato do Orchestrator' --json
orca bot tools --bot 'Nome exato do Orchestrator' --json
```

Conferir o cadastro confirma a configuração. Em uma conversa compatível, peça ao Orchestrator para exibir uma execução do chat e verifique se o Orca apresenta o cartão. Se o cliente oferecer apenas texto, o Orchestrator devolve o resumo e indica **Fluxo** para consultar detalhes. Se o arquivo mudar de caminho após uma atualização, revise o cadastro. Para retirar a ferramenta daquele bot, use `orca bot tools rm legion --bot 'Nome exato do Orchestrator' --json`.

## Contexto e ações

O Orchestrator consulta a execução por meio do comando `node plugin/coordinator.mjs <domínio> <execução> card` no contexto autenticado do bot. O comando verifica a conversa e devolve somente a projeção do cartão. Passe a projeção tal como veio do comando à ferramenta `legion_execution`. O servidor MCP valida essa projeção e carrega o HTML local. A consulta de dados persistidos é responsabilidade do comando do Orchestrator.

**Atualizar**, **Revisar** e **Solicitar ação** criam pedidos por interação explícita no cartão. O Orchestrator confere a execução e a versão atuais antes de responder. Para aprovações e mudanças de estado, valem as autorizações e a confirmação na interface de execução. Se a ponte do chat estiver indisponível, o cartão exibe o texto do pedido para copiar. Se o recebimento estiver incerto, confira a conversa antes de tentar novamente.

Os totais de consumo vêm de observações registradas por tentativa. O cartão diferencia uma medida zero de uma medida indisponível. Evidências exibem o rótulo e a revisão. As referências completas permanecem na execução.

## Verificação

```sh
node --test scripts/chat.test.mjs
```

Os testes cobrem projeção, validação do contrato e descoberta e chamadas JSON-RPC pela entrada e saída padrão. A interface usa o protocolo de [MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx).
