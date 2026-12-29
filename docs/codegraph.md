# Graph: o mapa do código da equipe

[Legion](../README.md) · [Plugin](plugin.md) · [Diagnóstico](diagnostico.md)

A aba **Graph** reúne os projetos da equipe em um índice só, feito com o [CodeGraph](https://github.com/colbymchenry/codegraph). O bot e os especialistas consultam símbolos, chamadas, rotas e impacto antes de varrer arquivos. É opcional: sem o Graph, o Legion trabalha como antes.

## Começar

| Situação | O que você encontra |
| --- | --- |
| Atualizou o Legion e já tinha equipe | A aba lista os projetos da equipe com as chaves **desligadas**. Nada é instalado nem indexado até você ligar uma. |
| Equipe nova | O **Resumo** do setup traz o Graph ligado, com os projetos ou o grupo que você escolheu. Desligue ali se não quiser. |

Na primeira vez, o Legion instala o CodeGraph 1.6.7 pelo npm, depois do seu clique. Ele ocupa cerca de 300 MB na pasta do Legion, não é uma instalação global e não muda o PATH nem a configuração do Claude ou do Codex.

## A lista e a fila

- **Ligar** põe o projeto na fila. Um projeto é indexado por vez, na ordem em que as chaves foram ligadas. Quem termina já pode ser consultado.
- **Desligar** tira o projeto do índice e mantém a linha.
- **Ligar de novo** não refaz o índice: o Legion guarda a versão anterior, põe ela de volta e relê só o que mudou. Vale para a última mudança da lista. Se o servidor do bot estiver aberto nesse momento, a indexação é completa.
- **Remover** tira também da lista. **Adicionar projeto** abre os projetos do Orca que não estão na lista, inclusive os removidos, por projeto ou por grupo.
- Um projeto que não é da equipe entra com a etiqueta **Só consulta**. Os agentes leem o mapa dele, e o alcance das entregas não muda.
- Um projeto novo na equipe entra ligado, se ela já usa o Graph.
- **Sincronizar a cada** vai de 5 minutos a 1 dia. O padrão é 15 minutos. A sincronização roda com o Orca aberto e relê só o que mudou. Ao reabrir, o que venceu é sincronizado.
- Uma falha não para os próximos da fila. O Legion tenta de novo sozinho, com espera crescente de até uma hora, e **Tentar de novo** antecipa.

## Raio-x do projeto

Toque em um projeto, na lista ou no desenho, para ver o que o índice sabe dele:

- rotas ou telas, funções, classes e interfaces;
- rotas por método;
- **Mudar aqui afeta mais gente**: os símbolos usados por mais arquivos do próprio projeto, sem contar o que fica em pastas de teste;
- as memórias aprovadas que citam o nome do projeto e os aprendizados aprovados dele;
- a branch indexada e a hora da sincronização.

Os números vêm do CodeGraph, que associa nomes por aproximação. Use como indicação de onde olhar com cuidado, não como contagem exata de dependências.

## O que os agentes recebem

- **Bot:** a ferramenta `codegraph`, já apontada para o índice da equipe. Se você tinha cadastrado uma ferramenta com esse nome, ela é preservada.
- **Especialistas de leitura e escrita:** um comando no briefing que só consulta. Ele recusa reindexar, apagar, instalar ou abrir o índice de outra equipe.
- **QA, Reviewer e demais verificadores:** não recebem. Eles avaliam uma revisão congelada, que o índice não representa.

Depois de atualizar o plugin, toque em **Atualizar o orquestrador** no Fluxo para o bot receber as instruções de consulta.

### Pergunta simples ou trabalho em equipe

| Situação | O que acontece |
| --- | --- |
| Pergunta pontual ao bot, como "quem chama isto?" | O bot responde na conversa com a consulta mais curta que resolva. Não abre entrega nem chama especialista. |
| Pedido com `Consulta:` ou que exige investigar | Vira uma execução no Fluxo, como antes. |
| Plano ou entrega | Os especialistas consultam o índice pelo comando do briefing. |

### Busca junto da memória

`recall` responde "por que é assim" e "onde está" de uma vez: as memórias e os aprendizados aprovados da equipe, ao lado dos símbolos do código sobre o mesmo assunto.

```sh
echo '{"query":"opt-out de notificações"}' | node ~/.orca/legion/coordinator.mjs <domínio> - recall
node ~/.orca/legion/coordinator.mjs <domínio> - code
```

O Legion não lê nem grava o `MEMORY.md` do bot, que continua sob cuidado do Orca. O bot é orientado a guardar na memória a decisão e o motivo, e a deixar com o índice o que muda com o código.

## Onde fica

```text
~/.orca/legion/codegraph/
  app/              o CodeGraph, só do Legion
  bin/<equipe>      o comando de consulta dos especialistas
  teams/<equipe>/   os arquivos de código dos projetos ligados e um .codegraph
  previous/         a versão anterior do índice de cada equipe
```

A pasta do plugin não serve para isso: o Orca confere o conteúdo dela e troca a pasta a cada versão.

Os arquivos em `teams/` são clones do sistema de arquivos. No APFS do macOS, o clone divide os mesmos blocos do original e quase não ocupa espaço. Em um disco sem esse recurso, vira uma cópia comum dos arquivos de código. Entram os arquivos versionados e os novos que o Git não ignora. Ficam de fora mídia, arquivos `.env`, chaves e o que está no `.gitignore`.

O Legion só lê os seus projetos. Um `.codegraph` que você já tenha em um projeto não é usado nem alterado. Desligar o último projeto apaga a pasta da equipe, e excluir a equipe também.

## Limites

- O índice mostra a **branch aberta** na pasta de cada projeto, inclusive o que ainda não tem commit. O briefing diz qual é e avisa quando ela não é a base da entrega.
- Uma ligação entre dois projetos pode ser só coincidência de nome. O CodeGraph não reconhece toda chamada HTTP de um aplicativo para a API. Os agentes são orientados a confirmar no código dos dois lados.
- O Legion desliga a telemetria e a checagem de versão do CodeGraph em toda chamada. O CodeGraph ainda guarda dados dos próprios processos em `~/.codegraph`.
- Os especialistas rodam com o seu usuário. O comando restringe o índice, não o acesso deles ao computador.

## Medições

Em um Mac com Apple Silicon, com três projetos reais (6.554 arquivos indexados):

| Operação | Medido |
| --- | --- |
| Primeira indexação dos três, em fila | 22 s |
| Sincronização sem mudança | 0,4 s |
| Índice em disco | 276 MB, e até outro tanto pela versão anterior |
| Espaço a mais para os clones dos arquivos | 3 MB |

Não são garantia de ganho em tokens ou tempo. Compare a mesma consulta com e sem o Graph pelo [consumo](diagnostico.md) que o Legion mede.

## Testes

```sh
node --test scripts/code-index.test.mjs scripts/recall.test.mjs
node scripts/testar-graph.mjs
```

O CodeGraph é simulado nesses testes. Nada é baixado.
