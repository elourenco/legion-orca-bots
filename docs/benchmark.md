# Benchmark controlado

[Legion](../README.md) · [Orquestração](orquestracao.md) · [Equipe](equipe.md)

O benchmark compara braços de execução nas mesmas tarefas. Um braço pode ser o Legion com a rota automática, o Legion com uma rota enxuta ou um agente único fora do Legion. Nenhum braço avalia o próprio resultado: o aceite é um comando de testes ocultos que roda na revisão final de cada braço.

## Protocolo

1. Escolha de 10 a 20 tarefas reais e fechadas do backlog. Para cada uma, escreva antes os testes de aceite e guarde-os fora dos repositórios que os agentes leem.
2. Dê o mesmo pedido, o mesmo aceite visível e a mesma base a todos os braços. Fixe modelos e esforço durante a rodada.
3. No Legion, preencha **Nova entrega → Mais opções → Rótulo de benchmark** com o nome do braço. Pelo chat, o orquestrador passa o rótulo em `experiment`.
4. Fora do Legion, registre para cada execução o SHA final, os tokens informados pelo provedor e os minutos de atenção humana.
5. Rode o aceite oculto em todos os SHAs e compare os braços.

## Coletar as entregas do Legion

```sh
node scripts/benchmark.mjs collect --experiment legion-auto
```

O comando lê `~/.orca/legion/state.sqlite` somente em leitura. Para outro banco, use `--db`. Cada linha traz a rota, o SHA final por repositório, os tokens, o tempo de trabalho, a espera por decisão humana, as correções, os vetos, as contestações e as dispensas. Tokens só entram quando todas as tentativas mediram entrada e saída. Valores ausentes ficam nulos, nunca zero.

## Pontuar com o aceite oculto

Monte um manifesto com as tarefas e as execuções de todos os braços:

```json
{
  "tasks": [
    { "id": "busca-por-nome", "repo": "/caminho/absoluto/api", "accept": ["bash", "/caminho/oculto/busca-por-nome.sh"] }
  ],
  "runs": [
    { "arm": "legion-auto", "task": "busca-por-nome", "sha": "<sha completo>", "tokens": 182000, "humanMinutes": 6 },
    { "arm": "agente-unico", "task": "busca-por-nome", "sha": "<sha completo>", "tokens": 64000, "humanMinutes": 14 }
  ]
}
```

```sh
node scripts/benchmark.mjs score --manifest benchmark.json --timeout 600
```

Para cada execução, o script cria uma worktree destacada no SHA, roda `accept` sem shell, registra aprovação ou falha e remove a worktree. O checkout de origem não muda. O resumo por braço traz a taxa de acerto, a mediana e a média de tokens, os tokens por acerto e os minutos humanos. Os tokens por acerto só aparecem quando todas as execuções do braço mediram consumo.

## Leitura dos resultados

Compare braços só com a mesma base, as mesmas tarefas e os mesmos modelos. Separe a espera por aprovação do tempo de trabalho. Uma diferença em poucas tarefas não basta para concluir: repita a rodada ou aumente a amostra antes de mudar a rota padrão.
