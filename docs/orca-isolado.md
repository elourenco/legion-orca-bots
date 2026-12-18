# Verificação isolada do Orca

Em macOS, execute com o Orca CLI instalado. O teste usa a API local do Orca 1.4.313.

```sh
node scripts/testar-orca-isolado.mjs
node scripts/testar-orca-isolado.mjs --codex '/caminho/absoluto/do/binário/codex'
node scripts/testar-orca-isolado.mjs --claude '/caminho/absoluto/do/binário/claude' --agy '/caminho/absoluto/do/binário/agy'
```

O script cria um repositório Git, um perfil do Orca e um diretório de usuário temporários. Inicia `orca serve` em uma porta livre de loopback e confirma o identificador do runtime em cada resposta. Usa terminais da própria fixture e encerra o serviço ao terminar. A opção `--codex` inspeciona a adoção do binário nativo genuíno via wrapper, com credenciais de arquivo em diretório vazio e bloqueio de rede no Seatbelt.

## O que a fixture mede

- Adoção de um terminal Node em raw mode por `worker-start --terminal`.
- Registro do mesmo tipo de terminal por `orchestration dispatch` sem injeção de instrução.
- Identidade de Run, Task, Dispatch, terminal e encarnação do processo por recibo e `worker-show`.
- Encerramento do Dispatch por `worker_done` a partir do terminal atribuído.
- Diferença entre encerrar a atribuição e confirmar a saída do processo da PTY.
- Reconhecimento e prontidão do Codex genuíno em terminal interativo e na CLI com entrada mantida em pipe privado, quando solicitado.

`worker-start` exige um agente reconhecido. O supervisor Node da fixture recebe `agent_unconfigured`. Em um despacho sem injeção, o Orca registra a atribuição e aceita `worker_done` do terminal correspondente. A observação pode manter a vivacidade indeterminada. `worker-stop` encerra a atribuição e retorna `processAction: none` para esse tipo de despacho. Na fixture, `worker-release` retorna `retained`. O teste fecha então a PTY exata e confirma que o PID do supervisor deixou de existir.

### Reconhecimento por `worker-start --terminal`

| Processo genuíno em wrapper Node | Estado no Orca 1.4.313 |
| --- | --- |
| Codex CLI 0.178.0, TUI | `starting / awaiting_agent` na tela de autenticação, com prazo `readyBy` no recibo |
| Codex CLI 0.178.0, headless | `ready / input_accepted`, terminal e encarnação confirmados |
| Claude Code 2.1.352, headless | Reconhecido, com Dispatch em `failed / agent_readiness` antes de vincular a encarnação do processo |
| Antigravity, headless | `ready / input_accepted`, terminal e encarnação confirmados |

O estágio `input_accepted` confirma que o Orca entregou a entrada ao terminal do wrapper. A fixture mantém o pipe do provedor sem briefing e bloqueia a saída de rede. A validação cobre reconhecimento, prontidão e fronteiras do despacho antes de um turno de modelo.

Em um chat de bot autorizado, a CLI aceita `orca bot item link <número> dispatch:<id> --environment local --json`. Confirme antes o item e a conversa, a identidade do Dispatch, sua Run, sua Task e o terminal exato. Confira o vínculo na leitura seguinte do item. A fixture não cria bots nem testa a associação de um item real.
