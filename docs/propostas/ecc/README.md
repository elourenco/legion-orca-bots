# ECC como primeira fonte externa do Legion

[Plano de integração e critérios de aceite](plano.md) · [Atualizações das skills do Legion](atualizacoes.md)

O levantamento abaixo registra a análise que motivou a integração. O plano define o ECC como primeira fonte externa sincronizável, com revisão de versões e ativação por equipe. A candidata 1.0.15 contém as adaptações locais e a [implementação do plano](plano.md#estado-da-implementação), com a fonte externa desligada.

**Recomendação em 26/12/2026** — Priorizar capacidades que funcionem em qualquer projeto. Usar o ECC como referência para selecionar contexto, verificar resultados e avaliar regressões. Manter o Legion responsável pela entrega e o Orca pelas sessões.

O Legion deve funcionar mesmo quando não reconhece a stack. A equipe define as políticas compartilhadas, o projeto informa as convenções e a tarefa determina quais procedimentos são úteis. O ambiente que executa a etapa determina quais ferramentas estão disponíveis. Nenhuma linguagem, plataforma, ferramenta ou integração específica do ECC entra por padrão.

[Inventário das 329 skills em CSV](inventario.csv) · [ECC 2.2.3][ecc] · [Legion 1.0.14][legion]

## O que foi medido

Comparei os commits `88e768f` do ECC e `2ed5b1e` do Legion. As versões vêm de `VERSION` e `orca-plugin.json`. A branch de trabalho local e os bots instalados ficaram fora da comparação.

| Medida | Resultado | Como interpretar |
| --- | ---: | --- |
| Arquivos principais do ECC | 329 | Um `skills/<id>/SKILL.md` por pasta. Somam 3.266.142 bytes em UTF-8. O Legion contém 40 nessa mesma estrutura. |
| Aceitos individualmente pelo Legion | 286 | Passaram pela validação de domínio e pela preparação de um briefing local, um por vez. |
| Incluídos integralmente | 159 | Até 8 KiB por Markdown. O texto acompanha toda tentativa em que a skill está selecionada. |
| Referenciados por arquivo | 127 | Acima de 8 KiB. O especialista recebe o resumo e o caminho para leitura. |
| Bloqueados | 43 | Todos acionaram `containsCredential`. Isso detecta padrões e não comprova a existência de segredos. |
| Pastas com outros arquivos | 54 | Incluem 47 das 286 aceitas. A presença de anexos exige inspeção. Alguns são exemplos, outros são necessários para executar o procedimento. |

Os arquivos principais cabem individualmente no limite de 64 KiB. O limite agregado é mais restritivo. [O provedor][providers] verifica o JSON com tarefa, SOUL, textos completos das skills e documentos contra 256 KiB **antes** de separar arquivos sob demanda. [O perfil][profiles] limita a união das skills comuns e específicas do projeto a 40. Esses valores medem bytes e quantidade de entradas. O consumo de tokens depende do modelo e das leituras efetuadas.

Em [react-native-patterns][rn] e [api-design][api], exemplos de autenticação acionaram o filtro. Em [backend-patterns][backend], uma atribuição a uma variável de token foi suficiente. Para aproveitar os procedimentos, reescrever os exemplos segundo as convenções do projeto, revisar o conteúdo e repetir a validação. Preservar a proteção e distinguir na mensagem de diagnóstico tamanho, credencial e formato inválido.

### O que acontece ao ampliar a biblioteca

Simulei as 286 entradas aceitas como overrides em memória. Usei os perfis de referência do Legion, [detecção de stack][stack] e [sugestões do editor][suggestions]. A tabela conta apenas sugestões do ECC. Nenhuma foi ativada. Os cinco casos reproduzem comportamentos do seletor com o catálogo ampliado. São exemplos de teste e não representam a distribuição de stacks dos usuários nem definem prioridades de suporte.

| Cenário do CSV | Manifesto mínimo e perfil | Sugestões | Observação |
| --- | --- | ---: | --- |
| `app` | React Native e TypeScript, Developer | 11 | O termo `ios` aproxima Cisco IOS do iOS da Apple. A skill de React Native estava entre as bloqueadas. |
| `api` | Elysia e TypeScript, Developer | 9 | Apareceram Bun, Spring Boot e Quarkus. A tag genérica `backend` bastou para sugerir os dois frameworks Java. |
| `go-qa` | go.mod, QA Engineer | 1 | A sugestão foi `golang-testing`. |
| `go-review` | go.mod, Reviewer | 1 | A única sugestão foi `product-lens`. Ao normalizar “go/no-go”, o seletor encontrou a palavra `go`. |
| `swift` | Package.swift, Developer | 3 | A sugestão inclui concorrência do Swift 6.2. O detector reconhece o nome do arquivo, sem verificar versão ou modo de isolamento. |

O editor usa papel e tags, com correspondência textual para skills do domínio. O pedido da etapa não participa desse cálculo. Para ampliar a biblioteca, usar identificadores específicos de plataforma e tecnologia, como `apple-ios` e `cisco-ios`. Exigir evidência do framework quando a skill for específica. Se houver só uma tag ampla, manter a busca manual. Uma sugestão deve mostrar por que apareceu e permitir recusa.

## O que aproveitar do ECC

Além das skills, a árvore contém 72 Markdown diretamente em `agents/`, 99 em `commands/` e 121 em `rules/<pasta>/`. São contagens de arquivos, sem inferir quantos comandos estão ativos em cada provedor. O [catálogo de ambientes][harness] não lista o Orca.

| Área | Evidência no ECC | Decisão para o Legion |
| --- | --- | --- |
| Distribuição | [Perfis][install] e [componentes][components] agrupam módulos. [Regras][rules] combinam uma camada comum com orientações específicas. | Oferecer conjuntos opcionais por stack. Reutilizar Biblioteca, perfis e `projectSkills`. Preservar instruções e overrides da equipe. |
| Seleção de contexto | [Índice de metadados][index] ligado à versão do catálogo, [busca local][retrieval] por termos e fragmentos de caracteres, [política de seleção][selection] com critérios de confiança e recusa. | Começar com critérios explícitos de aplicabilidade. Medir antes de acrescentar ranqueamento. Em uma etapa futura, destacar as skills já autorizadas mais relevantes ao pedido. |
| Avaliação | [Testes de roteamento][routing] separam pedidos diretos, paráfrases e amostra reservada. [Replay][replay] usa respostas gravadas e falha quando falta a resposta esperada. | Testar seleção em português e inglês, inclusive pedidos negativos. Usar respostas sintéticas para ferramentas. Manter o [benchmark de entregas][bench] como prova independente de resultado. |
| Especialização | [Go Reviewer][go], [Swift Reviewer][swift] e [TypeScript Reviewer][ts] incluem procedimentos, ferramentas e modelo. | Adaptar as perguntas de revisão como skills do Reviewer existente. Descartar as escolhas de modelo e ferramentas do agente de origem. Evitar nova sessão para cada linguagem. |
| Verificação | [Verification Loop][verify] reúne verificações do projeto. | Aproveitar a lista para encontrar lacunas. [Checks][checks] executa os comandos do projeto e [Requirements][reqs] relaciona provas a critérios. Uma instrução textual não comprova aprovação. |
| Memória | [Continuous Learning v2][learn] observa atividade por hooks e propõe padrões por projeto. O [observador][observer] vem desabilitado nessa configuração. | Adiar captura automática. Se houver demanda, sugerir uma memória a partir de uma correção aceita, com origem, escopo e revisão humana. O [briefing][runtime] já filtra memórias aprovadas. |
| Hooks e MCP | [Perfis de hooks][hooks] e integrações dependem das capacidades do ambiente. | Não importar configurações globais, servidores ou scripts. [O Orca entrega os MCPs][providersdoc] e parte das restrições dos especialistas é comunicada por instrução. Uma skill não concede acesso nem garante isolamento técnico. |
| Orquestração | [ECC2][ecc2] é apresentado como alpha. Já há [delegação e runners próprios][manager], [recuperação][daemon] e [worktrees][worktree]. | Manter um único responsável pelo despacho, retomada e Git. Dois coordenadores precisariam reconciliar processos, revisões e falhas de início. Não há evidência de vantagem para justificar essa integração. |

A licença da [raiz do ECC][license] é MIT. Nos cabeçalhos das skills, 10 declaram MIT, 8 declaram [Apache-2.0][apache], uma declara [CC-BY-SA-4.0][cc] e 310 omitem o campo. O CSV registra somente a declaração do cabeçalho. Antes de redistribuir uma adaptação, verificar a origem e os arquivos auxiliares, manter avisos aplicáveis e registrar o commit em [skills/NOTICE.md][notice]. A [política de adaptação do ECC][adapt] também favorece procedimentos próprios do ambiente de destino.

## Prioridades independentes de stack

A ordem abaixo considera a utilidade em projetos distintos e as lacunas do Legion. Cada referência orienta a adaptação de um procedimento existente. Carregar todas as skills em todos os perfis aumentaria o contexto mesmo nas etapas que dispensam esses procedimentos.

| Prioridade | Referência do ECC | Aplicação no Legion | Critério de aceite |
| --- | --- | --- | --- |
| 1 | [iterative-retrieval][iterative] | Buscar contexto por etapa. Começar pelas instruções do projeto e pelos arquivos afetados. Ampliar a leitura só para resolver lacunas concretas. | Uma tarefa localizada em um monorepo usa as convenções do módulo correto e não herda ferramentas de outro módulo. |
| 2 | [verification-loop][verify] | Reutilizar a verificação existente com os procedimentos definidos pelo projeto, incluindo validação manual quando aplicável. | Distinguir verificação aprovada, falha, indisponível e não aplicável. A falta de uma ferramenta nunca conta como sucesso. |
| 3 | [eval-harness][eval] | Avaliar mudanças nas sugestões e nos procedimentos do próprio Legion com casos positivos, negativos e reservados. | Uma atualização que passe a recomendar uma tecnologia incompatível falha no teste de regressão. Essa avaliação fica fora do caminho de execução das entregas. |
| 4 | [search-first][search] | Consultar primeiro o código, as dependências e as decisões existentes. Usar fontes externas só quando disponíveis e autorizadas. | Uma solução já existente é identificada sem exigir rede, serviço externo ou nova sessão. |

### Quando sugerir uma especialização

1. **Equipe e projeto.** Respeitar a configuração explícita, incluindo recusas, skills obrigatórias e versões personalizadas. Uma sugestão não pode conceder acesso ou alterar o perfil compartilhado.
2. **Tarefa e escopo.** Identificar o papel, a operação e os módulos envolvidos. Por exemplo, [contract-first][contract] faz sentido quando há um contrato compartilhado a alterar, independentemente da linguagem ou do número de repositórios.
3. **Compatibilidade.** Usar evidências do módulo para conferir tecnologia e versão. Conferir os pré-requisitos da skill no ambiente de execução, que pode ser diferente da máquina de quem fez o pedido. A presença de uma ferramenta no computador não prova que o projeto a utiliza.
4. **Ausência de evidência.** Sem correspondência confiável, manter o fluxo geral e a seleção manual. Se faltar uma capacidade obrigatória, informar o impedimento da etapa e preservar o restante da configuração. Não instalar dependências ou trocar provedores automaticamente.

### Piloto de portabilidade

Repetir a mesma tarefa no mesmo projeto em dois ambientes com ferramentas diferentes. Ambos devem preservar os critérios de aceite e as escolhas da equipe. Se um deles só puder verificar o resultado na CI, indicar a verificação pendente até receber evidência da revisão correta. A indisponibilidade local não deve desativar a ferramenta para os demais desenvolvedores.

Incluir também um projeto sem stack reconhecida, um repositório com módulos independentes e uma mudança apenas de documentação. Confirmar que cada cenário recebe somente procedimentos pertinentes. Em execuções simultâneas, isolar o diagnóstico de capacidades por ambiente, projeto e perfil. Revalidar a disponibilidade antes do uso sem repetir a descoberta completa a cada mensagem.

### Adoção e recuperação

1. **Medir o seletor atual.** Combinar os cinco casos observados com o piloto de portabilidade, negações e pedidos sem skill aplicável. Medir acerto na primeira e nas três primeiras posições, sugestões indevidas e abstenções. Usar casos reservados para evitar ajustar regras apenas aos exemplos conhecidos.
2. **Experimentar com uma equipe isolada.** Importar a adaptação revisada com identificador novo e associá-la somente aos projetos e papéis escolhidos. O conteúdo do override pertence ao domínio. Alterar um identificador já compartilhado afetaria outros perfis. Usar o fluxo atual, sem migração de banco, alterações globais ou concessões adicionais.
3. **Comparar entregas.** Rodar os braços Legion atual e Legion com o procedimento em avaliação nas mesmas 10 a 20 tarefas fechadas previstas no [protocolo][bench]. Fixar base, rota, modelos, esforço e capacidade. Separar espera humana, trabalho, correções e tokens por acerto quando a medição for completa. Comparar entregas aceitas por unidade de tempo sob a mesma concorrência. Para múltiplos repositórios, registrar o conjunto de SHAs e executar aceite conjunto isolado. O [score atual][score] avalia um repositório e SHA por execução.
4. **Expandir só com evidência.** Exigir que os casos negativos conhecidos deixem de sugerir tecnologias incompatíveis, que as permissões permaneçam iguais e que o piloto melhore o aceite ou reduza retrabalho sem regressão relevante de tempo e custo. Sem resultado conclusivo, manter a opção experimental.

Se o catálogo crescer, guardar metadados locais por versão e domínio. Hoje [catalog()][domains] lê o Markdown de todas as entradas em paralelo. Evitar fazer essa leitura por solicitação, limitar a concorrência na atualização e publicar o índice completo de uma vez. Revalidar a origem antes do uso. Um índice indisponível deve desativar sugestões adicionais. Uma skill obrigatória ausente deve continuar impedindo o início com diagnóstico explícito.

Para reverter o piloto, retirar a associação nos perfis e preservar a versão usada por entregas em andamento. [claimStep][claim] usa a revisão do domínio e confere a política atual. O texto de uma skill empacotada é lido do disco durante a preparação. Antes de distribuir atualizações automáticas, vincular a versão do conteúdo à entrega e testar atualização, reinício e duas tentativas concorrentes sem misturar versões. Não remover conteúdo ainda referenciado nem repetir um despacho de resultado incerto.

## Método e limites

A árvore Git do ECC foi conferida sem truncamento. Cada Markdown foi lido como dado e comparado com o identificador de blob do commit. Em uma cópia temporária do Legion, com Node 22.23.5, cada arquivo entrou sozinho em `skillOverrides` de um domínio de teste. Foram executados `validateSkillMarkdown`, `validateDomain` e `prepareWorker` com perfil sintético, sem MCP, rede ou escrita no projeto. A classificação vem do briefing gerado. Os diretórios de tentativa foram descartados. Para as sugestões, o catálogo em memória reuniu os conteúdos aceitos e os perfis de referência.

As suítes `project-stack`, `skill-suggestions`, `providers` e `benchmark` passaram em **29 testes**. Não houve instalação, execução de código do ECC, início de workers, acesso a dados de equipes ou comparação de modelos. Passar na validação local não garante qualidade, segurança semântica, licença para redistribuição nem ganho de desempenho.

[ecc]: https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31
[legion]: https://github.com/elourenco/legion-orca-bots/tree/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6
[contract]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/contract-first/SKILL.md
[rn]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/react-native-patterns/SKILL.md#L305
[api]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/api-design/SKILL.md#L303
[backend]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/backend-patterns/SKILL.md#L108
[harness]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/lib/harness-capabilities.js
[install]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/manifests/install-profiles.json
[components]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/manifests/install-components.json
[rules]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/rules/README.md
[index]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/lib/context-routing-index.js
[retrieval]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/lib/context-retrieval.js
[selection]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/lib/context-selection.js
[routing]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/ci/evaluate-context-routing.js
[replay]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/lib/eval-harness/replay.js
[go]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/agents/go-reviewer.md
[swift]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/agents/swift-reviewer.md
[ts]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/agents/typescript-reviewer.md
[verify]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/verification-loop/SKILL.md
[learn]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/continuous-learning-v2/SKILL.md
[observer]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/continuous-learning-v2/config.json
[hooks]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/scripts/lib/hook-flags.js
[ecc2]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/ecc2/README.md
[manager]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/ecc2/src/session/manager.rs#L1615
[daemon]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/ecc2/src/session/daemon.rs#L58
[worktree]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/ecc2/src/worktree/mod.rs#L136
[license]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/LICENSE
[apache]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/carrier-relationship-management/SKILL.md
[cc]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/osint-investigation/SKILL.md
[adapt]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/docs/skill-adaptation-policy.md
[iterative]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/iterative-retrieval/SKILL.md
[eval]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/eval-harness/SKILL.md
[search]: https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/search-first/SKILL.md
[providers]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/providers.mjs#L307
[profiles]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/profiles.mjs#L164
[stack]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/project-stack.mjs
[suggestions]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/skill-suggestions.mjs#L38
[bench]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/docs/benchmark.md
[score]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/scripts/benchmark.mjs#L110
[checks]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/checks.mjs#L85
[reqs]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/requirements.mjs#L109
[runtime]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/runtime.mjs#L275
[providersdoc]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/docs/provedores.md
[notice]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/skills/NOTICE.md
[domains]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/domains.mjs#L235
[claim]: https://github.com/elourenco/legion-orca-bots/blob/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6/plugin/executions.mjs#L621
