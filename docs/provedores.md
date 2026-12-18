# Provedores dos workers supervisionados

O Legion prepara um contexto temporário para cada despacho e usa `orchestration dispatch` com entrega por contexto. O supervisor começa o turno depois que o Orca retorna os IDs da tarefa e do despacho. A CLI recebe o briefing aprovado pelo Legion, a SOUL, as skills escolhidas e o recorte de arquivos do perfil. O supervisor que ocupa o próprio terminal envia `worker_done` por meio da CLI do Orca e conserva um resultado local para conciliar falhas de transporte. O Legion observa a espera, o cancelamento e a saída do processo pelo registro do supervisor.

## Provisionamento do host

| Provedor | CLI nativa | Referência de credencial independente | API do modelo |
| --- | --- | --- | --- |
| Claude | `claude` | `LEGION_CLAUDE_API_KEY` | Anthropic Messages |
| Codex | `codex` | `LEGION_CODEX_API_KEY` | OpenAI Responses |
| Antigravity | `agy` | `LEGION_ANTIGRAVITY_API_KEY` | Gemini Developer API |

A referência deve existir no ambiente do supervisor do terminal Orca. A chave real fica na memória desse supervisor. A CLI do provedor recebe apenas um segredo descartável que autoriza a rota HTTP no loopback da máquina. O supervisor encaminha a requisição para o endpoint HTTPS fixo da API selecionada. Os orçamentos, a validade da chave, o acesso ao modelo e o esforço aceito exigem verificação com a conta autorizada.

Em macOS, o `sandbox-exec` parte de `deny default` e restringe a CLI ao estado temporário, aos dados estritamente necessários do runtime e ao porto do relay. Não há acesso de leitura direta ao checkout. O relay valida segredo, método, rota e modelo, limita requisições e mantém ferramentas hospedadas pelo modelo fora do envelope. O Codex precisa do IPC de sincronização de preferências gerenciadas do macOS. O Claude precisa ler os dados ICU do sistema. O Antigravity precisa fazer bind no loopback para iniciar o servidor embutido. A CLI do provedor usa o diretório temporário como HOME, sem variáveis de contexto Orca.

Em Linux, o diagnóstico usa Bubblewrap quando disponível e verifica o arranque sem rede. O transporte isolado até a API ainda não foi comprovado em Linux, portanto o diagnóstico bloqueia a execução nesse host.

## Leitura e propostas de edição

Um perfil sem ambiente MCP pode trabalhar com arquivos de texto selecionados diretamente. Para o primeiro teste, configure MCPs vazios, herança desativada, GitHub desativado e rede, comandos e escrita desativados. Autorize um arquivo de documentação simples do worktree e peça ao worker que cite uma sentença dele. Use somente material que possa ser enviado à API do provedor.

Para consultar diretórios ou propor alterações, o worker usa ferramentas locais autenticadas. Os caminhos são relativos ao worktree e precisam estar na autorização do perfil. O broker rejeita links simbólicos, caminhos privados, formatos incompatíveis e material que corresponde aos padrões de credenciais do Legion. Cada leitura fornece o hash SHA-256 da pré-imagem. Propostas incluem o novo conteúdo e o hash lido, ou `null` para um arquivo novo.

O coordenador pode publicar a proposta depois de validar a aprovação para aquele conteúdo específico. O aplicador confere a pré-imagem, publica via link exclusivo e conserva o inode original no diretório de recuperação. Em caso de conflito, ele tenta recuperar somente os destinos ainda pertencentes à operação e informa o diretório de recuperação. O backup e o destino precisam estar no mesmo sistema de arquivos. O diretório privado de recuperação contém `intent.json`, os arquivos deslocados e, quando confirmado, `receipt.json`.

Para MCPs externos, cada servidor e cada ferramenta precisam constar na política local de leitura para o par perfil e worktree. O broker verifica a política novamente no início do despacho. A referência ao servidor não substitui o provisionamento nem a validação operacional da ferramenta. Um perfil que solicite um MCP indisponível permanece bloqueado. A execução de comandos ou rede geral por ferramentas permanece bloqueada neste runtime.

Perfis que já usam o relay de ferramentas recebem orientações pela função `legion_messages`. Cada orientação pertence a um conjunto específico de Run, Task e Dispatch. O status de leitura indica que a ferramenta consultou a orientação. A execução de um perfil que recebe apenas texto usa o briefing inicial da tarefa.

## Homologação

```sh
node --test scripts/providers.test.mjs
LEGION_TEST_NATIVE_PROBES=1 node --test scripts/providers.test.mjs
node scripts/testar-provedores-orca.mjs
node scripts/testar-provedores-orca.mjs --runtime
```

A segunda execução requer macOS fora de outro sandbox Seatbelt. Ela usa credenciais descartáveis e um relay offline que devolve uma resposta sintética. Valida o arranque das CLIs reais, a descoberta de MCP em uma combinação compatível e a rejeição de acesso a arquivos, executáveis e outros portos. Nenhuma chamada a uma API de modelo ou conector externo é feita nessa suíte.

A terceira execução cria um runtime Orca local descartável, sem pareamento e com um único checkout sintético. Ela vincula cada supervisor real ao despacho e só então libera o briefing. Para cada CLI, o relay devolve uma resposta de sucesso válida e um HTTP 400 em despachos separados. O teste confere o resumo no mailbox nativo, o uso de tokens sintético, os IDs do despacho e o `worker_done` com o desfecho correspondente. A instância e os contextos de teste são removidos ao concluir.

O modo `--runtime` cria um domínio em memória e executa `bindItem`, `startWorker` e `observeWorker` para uma consulta com lacuna, delegada a um Researcher sem MCP externo. Run, Task, terminal, despacho e observação usam a CLI da instância Orca temporária. As chamadas de contexto do bot e do item usam um registro de teste. A prova confere o vínculo entre Run, Task, pane e identidade do processo, além do resumo e das métricas persistidos pelo Legion.

Em macOS, o probe observou requisições de geração de Claude Code 2.1.352, Codex CLI 0.178.0 e Antigravity CLI 1.6.0. Claude e Antigravity também enviaram descrições das ferramentas autorizadas. No Codex, `gpt-5.4` e `gpt-5.4-mini` anunciaram a namespace do MCP. Com `gpt-6.2-sol` e `gpt-6.3-astra`, a CLI executou `initialize` e `tools/list`, mas não anunciou ferramentas no pedido ao modelo. O Legion bloqueia o perfil que exige MCP nessas combinações, preservando o modelo selecionado. Perfis sem MCP continuam sujeitos ao probe da rota de geração normal.

Para homologar uma conta, rode um despacho em um checkout e chat de teste com credencial separada e um arquivo autorizado. Confira a associação do despacho ao item, o resultado da CLI e o estado final registrado pelo Orca. Confirme uma consulta real para cada MCP provisionado e, para propostas de edição, confira a prévia, a aprovação por hash e a pré-imagem resultante no diretório de recuperação.

- [Referência da CLI Codex](https://learn.chatgpt.com/docs/cli/reference) e [configuração MCP](https://learn.chatgpt.com/docs/extend/mcp)
- [Referência da CLI Claude](https://code.claude.com/docs/en/cli-reference) e [modo headless](https://code.claude.com/docs/en/headless)
- [Modo headless do Antigravity](https://antigravity.google/docs/cli/headless/) e [autenticação com a API Gemini](https://antigravity.google/docs/gemini-api/)
