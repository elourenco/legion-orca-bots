# Cartão Legion no chat

O cartão mostra as etapas da execução, plano, decisões, evidências, diagnóstico e consumo observado. Expanda os detalhes, filtre por pendências ou use tela cheia quando o host oferecer esse modo. O retorno textual acompanha toda consulta da ferramenta. O cartão e o retorno seguem o idioma que o painel guardou ao abrir; antes da primeira abertura do painel, ficam em português. Os pedidos que o cartão envia ao orquestrador continuam em português.

## Ativar no bot

**Ativar orquestrador** cadastra a ferramenta do Legion no bot da equipe no mesmo passo, pela aba **Equipe → Ativação** ou pelo setup inicial. A prévia da ativação avisa, em **O que será alterado?**. Vale nas conversas novas. Na mesma aba, o cartão **Cartões no chat** mostra como o cadastro ficou. Em uma equipe ativada antes desta versão, ou se o Orca recusar o cadastro, **Ligar cartões no chat** faz o mesmo sem reativar. Se o cadastro apontar para outra instalação ou outro bot, ou se o Orca não conseguir iniciar o servidor, o botão vira **Atualizar cadastro** e troca o registro antigo pelo atual. As outras ferramentas do bot não são alteradas.

Para cadastrar pelo terminal, abra **Cadastrar pelo terminal** no mesmo cartão e copie o comando. Confira o bot e o caminho absoluto da instalação ativa antes de executar. Esta configuração fica no bot selecionado.

```sh
orca bot tools add 'node "/caminho absoluto/.orca/legion/coordinator.mjs" --stdio --bot UUID_DO_BOT' --name legion --bot UUID_DO_BOT --json
orca bot tools --bot 'Nome exato do Orchestrator' --json
```

Conferir o cadastro confirma a configuração. Em uma conversa compatível, peça ao Orchestrator para exibir uma execução do chat e verifique se o Orca apresenta o cartão. Se o cliente oferecer apenas texto, o Orchestrator devolve o resumo e indica **Fluxo** para consultar detalhes. O worker atualiza o coordenador no caminho fixo a cada inicialização. Se o cadastro antigo aponta para uma pasta de versão, use **Atualizar cadastro** na aba Ativação. Para retirar a ferramenta daquele bot, use `orca bot tools rm legion --bot 'Nome exato do Orchestrator' --json`.

## Documentos publicados

Use o UUID do mesmo bot nos dois argumentos. Cadastros antigos com apenas `--stdio` continuam oferecendo a consulta de execução. Para habilitar documentos, atualize o cadastro com o comando mostrado no domínio.

Ao concluir o planejamento, passe a `legion_documents` os campos `domainId`, `jobId` e `revision` da publicação. O servidor confere o vínculo do bot com a demanda e o Home local aberto. O cartão mostra apenas título, versão e documentos disponíveis. **Visualizar** abre a revisão indicada no painel. Se o painel não abrir, selecione **Fluxo → entrega → Documentos** e escolha a versão. Cada corpo admite até 256 KiB em UTF-8. A aba Fonte exibe o Markdown original. O leitor verifica a integridade internamente. Execuções antigas conservam o resumo.

O comando de navegação é restrito à interface do cartão. O leitor não aprova trabalho, não executa HTML e não baixa imagens ou links. Com instalações local e de catálogo simultaneamente ativas e ambíguas, use a entrada manual.

## Aprovação de implementação

Para uma entrega, publique especificação e plano juntos. Após o cartão dos documentos, o orquestrador faz a pergunta de `decision-question` com a ferramenta nativa de pergunta da sessão, e as três opções aparecem em um cartão no chat. Sem essa ferramenta, a pergunta e as opções vão em texto. A decisão também pode ser tomada no painel: com o cartão aberto, o aviso do painel espera na fila, e o Fluxo avisa que há uma pergunta aberta na conversa. A resposta do chat registra apenas intenção via `decision-intent`. A transcrição do Orca não comprova autoria humana nem vincula a resposta à geração da pergunta. **Abrir confirmação** leva à decisão da versão exibida em **Fluxo → demanda → Revisar e aprovar**. Sem painel disponível, mantenha a decisão pendente e indique a mesma versão na conversa original. Pular, fechar, expirar, adiar ou escrever uma resposta ambígua deixa a execução pendente. Planejamento de leitura termina sem autorização.

O painel confere o Home local do responsável, o bot, o item, a Run e a revisão do domínio. Ao aprovar o plano, **Confirmar** também registra as resoluções feitas no chat. Se ainda houver comentários abertos, resolva-os ou marque explicitamente a opção de aprovar sem resolvê-los. A dispensa fica registrada separadamente. Se a lista mudar, abra a decisão novamente. Uma decisão anterior sem os vínculos necessários exige novo planejamento. Os especialistas de escrita alteram os arquivos direto na worktree; a revisão e a publicação continuam com você. A autorização não inclui commit, envio externo, merge ou deploy.

## Contexto e ações

O Orchestrator consulta a execução por meio do comando `node plugin/coordinator.mjs <domínio> <execução> card` no contexto autenticado do bot. O comando verifica a conversa e devolve somente a projeção do cartão. Passe a projeção tal como veio do comando à ferramenta `legion_execution`. O servidor MCP valida essa projeção e carrega o HTML local. A consulta de dados persistidos é responsabilidade do comando do Orchestrator.

**Atualizar**, **Revisar** e **Solicitar ação** criam pedidos por interação explícita no cartão. O Orchestrator confere a execução e a versão atuais antes de responder. Para aprovações e mudanças de estado, valem as autorizações e a confirmação na interface de execução. Se a ponte do chat estiver indisponível, o cartão exibe o texto do pedido para copiar. Se o recebimento estiver incerto, confira a conversa antes de tentar novamente.

Os totais de consumo vêm de observações registradas por tentativa. O cartão diferencia uma medida zero de uma medida indisponível. Evidências exibem o rótulo e a revisão. As referências completas permanecem na execução.

## Verificação

```sh
node --test scripts/chat.test.mjs
```

Os testes cobrem projeção, validação do contrato e descoberta e chamadas JSON-RPC pela entrada e saída padrão. A interface usa o protocolo de [MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx).
