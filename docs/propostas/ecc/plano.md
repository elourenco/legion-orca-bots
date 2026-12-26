# Integração do ECC como primeira fonte externa do Legion

**Decisão proposta** — Criar uma biblioteca local com três origens iniciais. O Legion fornece o conteúdo nativo, cada equipe mantém suas personalizações e o [ECC](https://github.com/affaan-m/ECC) será a primeira fonte externa sincronizável do catálogo. As adaptações de terceiros já empacotadas continuam sob gestão da versão do Legion. A equipe pode consultar atualizações, comparar versões, aprovar itens específicos e escolher onde usá-los. O Legion continua responsável por seleção, autorização e entrega. O Orca mantém as sessões e os workers.

[Levantamento e experimento](README.md) · [Inventário do ECC](inventario.csv) · [Atualizações locais](atualizacoes.md) · [Guia de uso](../../fontes.md) · [Base examinada, Legion 1.0.14](https://github.com/elourenco/legion-orca-bots/tree/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6)

### Estado da implementação

Em 26/12/2026, a candidata 1.0.15 implementa I0 a I6 com tudo desligado por padrão. [Guia de uso](../../fontes.md)

| Etapa | Implementado | Evidência | Ainda pendente |
| --- | --- | --- | --- |
| I0 | Corpus, falsos positivos reproduzidos e briefing legado registrado | `legacy-baseline.test.mjs`. Briefings idênticos aos da 1.0.14 nos sete perfis. | — |
| I1 | Adaptador ECC, segunda fonte sintética, índice do pacote | `sources.test.mjs`. Na revisão `88e768f`, 329 de 329 blobs e os mesmos 43 bloqueios por credencial do inventário. | — |
| I2 | Módulos com evidência, herança só por workspace declarado, capacidades observadas | `applicability.test.mjs` | Versão comprovada só para dependência exata em `package.json`. |
| I3 | Consulta, comparação e sugestões por evidência | `testar-fontes.mjs`, em 11 idiomas e duas larguras | — |
| I4 | Banco v3 com barreira, backup conferido e conteúdo fixado | `source-delivery.test.mjs`. A 1.0.14 aberta não reserva e, reaberta, recusa o banco. | Custo de retenção: o conteúdo fixado não é removido. |
| I5 | Aprovação, vínculo, revogação e destaque por operação da tarefa | Mesmos testes, com Orca simulado e briefing real | Prova em uma sessão real do Orca, benchmark pareado, recursos auxiliares e outros tipos de conteúdo. |
| I6 | Propostas com adesão, escopo e revogação | Mesmos testes | Entrega por módulo, que depende de a etapa informar o módulo. |

Duas decisões diferem do texto abaixo. A aba se chama **Fontes** porque **Perfis e acessos** já tem uma Biblioteca. O transporte usa o Git isolado da configuração pessoal, que não informa o prazo de nova consulta da origem: após uma falha, o Legion espera um minuto.

### Sequência de entrega

As etapas E1 a E6 detalham a integração externa dentro dos incrementos do Legion. Cada linha representa uma entrega verificável. O primeiro piloto mostra o ECC no painel. O segundo permite que um worker use um item aprovado mesmo sem conexão.

| Ordem | Integração | Resultado observável |
| --- | --- | --- |
| I0 | Linha de base e casos do ECC | Executar os testes atuais, registrar a seleção legada e reproduzir colisões sem depender de rede. |
| I1 + E1 e E2 | Adaptador ECC e catálogo comum | Ler uma revisão fixa do ECC e uma segunda fonte sintética pelo mesmo contrato. Exibir origem, hash, compatibilidade e impedimentos. |
| I2 | Descoberta de contexto | Identificar módulo, tarefa, papel e ambiente sem presumir tecnologia ou provedor. Pode avançar em paralelo a I1. |
| I3 + E3 e E4 | Sincronização e sugestões em prévia | A equipe opta pela fonte, compara versões e avalia recomendações locais. Ainda não envia conteúdo externo aos workers. |
| I4 | Persistência e recuperação | Fixar conteúdo aprovado e validar que processos antigos não ignoram os vínculos novos. |
| I5 + E4 e E5 | Uso por etapa e verificação | Aplicar uma escolha explícita a uma equipe piloto, comprovar o conteúdo recebido e repetir a entrega offline. |
| I6 + E6 | Aprendizado opcional | Transformar feedback em propostas revisáveis, com escopo e revogação. Não é pré-requisito para usar o ECC. |

**Exemplo de ponta a ponta.** Uma equipe habilita o ECC, consulta uma revisão e encontra [contract-first](https://github.com/affaan-m/ECC/blob/88e768f5966094ce7ee163d205ce61c0a566ae31/skills/contract-first/SKILL.md). A equipe compara o original com a adaptação e aprova seu uso no papel e no projeto escolhidos. Na alteração de um contrato compartilhado, o Legion mostra por que a skill se aplica. O worker recebe a versão aprovada. Uma atualização posterior aparece como candidata. A tentativa interrompida retoma com os mesmos bytes, e outro projeto da equipe mantém seu briefing original. Esse caso é uma prova de integração, sem preferência por linguagem, arquitetura ou stack.

## 1. Experiência que queremos preservar

- **Equipe existente.** Atualizar o plugin e abrir o painel mantém IDs, vínculo do orquestrador, agentes, modelos, esforços, alternativas, SOUL, rotas, limites, memória, idiomas, MCPs, permissões, rascunhos e skills. A atualização não reativa bots. Sem adesão, o briefing segue o fluxo atual para a mesma versão dos conteúdos.
- **Equipe nova ou personalizada.** A criação continua funcionando com os perfis atuais, com perfis desabilitados e com papéis criados pelo usuário. Os procedimentos gerais usam as capacidades da sessão. Não exigir um nome de perfil padrão, linguagem, sistema operacional ou integração.
- **Projeto desconhecido.** A tarefa continua com os procedimentos escolhidos pela equipe e a biblioteca manual. Sem evidência suficiente, nenhuma especialização automática. Um requisito obrigatório sem evidência deixa a verificação pendente.
- **Mesma equipe em dois ambientes.** Cada execução verifica suas próprias capacidades. Uma ferramenta ausente no computador B não desmarca a configuração que funciona em A. Ausência local e ausência no ambiente do worker são estados distintos. A primeira versão atende aos hosts já suportados pelo Orca.
- **Entrega em andamento.** Não refazer escolhas, aprovações, reservas, verificações ou publicação ao atualizar o catálogo. QA e Reviewer continuam independentes e recebem a mesma revisão. Trabalhos legados mantêm a recuperação anterior.

## 2. Contratos atuais e limites da mudança

| Fonte no Legion | Comportamento observado | Invariante de integração |
| --- | --- | --- |
| [targets.mjs](../../../plugin/targets.mjs), [platform.mjs](../../../plugin/platform.mjs) | `repositoryTargets` distingue chaves de projeto e legadas. `saveDomain` preserva vínculos históricos de alvos removidos. | Resolver pela chave e conferir a raiz. Não transferir uma seleção porque outro repositório tem o mesmo alias. |
| [project-stack.mjs](../../../plugin/project-stack.mjs), [skill-suggestions.mjs](../../../plugin/skill-suggestions.mjs) | A leitura local agrega tags da árvore. A sugestão usa papel, tags e palavras do catálogo. | Acrescentar evidências por módulo sem modificar a resposta legada consumida por outras telas, inclusive MCP. |
| [profiles.mjs](../../../plugin/profiles.mjs), [domains.mjs](../../../plugin/domains.mjs) | `skillsForTarget` une a lista comum e a do alvo, sem duplicar. `skillRead` prefere o override. Campos de perfil são validados estritamente. | Preservar ordem, conteúdo escolhido, limite de 40, revisão e precedência. Não herdar os metadados de uma skill oficial em um override de mesmo nome. |
| [store.mjs](../../../plugin/store.mjs) | Há registros sem envelope e formatos `legion-targets-v2`, `legion-mcp-bindings-v1` e `legion-project-skills-v1`. O hash é do domínio e o formato é conferido na leitura. | Não reserializar revisões antigas nem alterar `user_version` ao abrir o painel. Exercitar também rascunhos com vínculos. |
| [executions.mjs](../../../plugin/executions.mjs), [runtime.mjs](../../../plugin/runtime.mjs) | `claimStep` usa `job.domainRevision` e revalida política vigente. `policyHash` não fixa os bytes do pacote. `brief` consulta memórias aprovadas no momento da tentativa. | Manter autorização revogável separada da identidade do conteúdo. A fixação proposta cobre skills, sem congelar permissões nem reintroduzir memórias revogadas. |
| [providers.mjs](../../../plugin/providers.mjs), [recovery.mjs](../../../plugin/recovery.mjs) | O worker recebe texto ou caminho acima de 8 KiB. O limite de 256 KiB considera o conteúdo integral. Apenas o Markdown principal é materializado. O contrato de tentativa é v1. | Preservar a leitura e limpeza de tentativas v1. Arquivos relativos exigem distribuição explícita. Nenhuma tentativa pode ser repetida só porque o retorno atrasou. |
| [setup.py](../../../plugin/setup.py), [instalacao.py](../../../plugin/instalacao.py), [pacote.py](../../../scripts/pacote.py) | A instalação gerenciada do bot, a biblioteca do plugin e a preparação dos workers são caminhos diferentes. O ZIP usa uma lista de arquivos permitidos. | Validar cada caminho em separado. O sucesso de um não comprova os demais. |

**Lacuna comprovada.** Ao simular 286 skills aceitas, o texto “go/no-go” sugeriu uma skill de produto para revisão em Go. A tag `ios` aproximou dois sistemas distintos. O termo `backend` sugeriu frameworks incompatíveis. Estes casos entram como regressões. A amostra não define quais stacks terão preferência.

## 3. Regras de decisão propostas

### Três níveis de aplicabilidade

| Nível | Critério | Como entregar |
| --- | --- | --- |
| Geral | Investigar o contexto, verificar resultados e reutilizar uma solução existente beneficia o papel. | Adaptar os procedimentos do próprio Legion. Evitar duplicar instruções ou anexar as mesmas skills a todos os papéis. Avaliar o seletor fora do caminho de execução. |
| Por tarefa | A operação exige um procedimento específico, como revisar um contrato, recuperar dados ou validar acessibilidade. | Usar o tipo da etapa, critérios aprovados e escopo declarado. Uma menção em texto de terceiros nunca autoriza uma ação. |
| Especializado | O módulo e a versão satisfazem os requisitos declarados da skill. O papel tem acesso suficiente. | Mostrar evidência, escopo, requisitos pendentes e efeito no briefing. Permitir recusa e seleção manual. |

### Entradas, saídas e precedência

Os nomes abaixo são contratos propostos para os novos módulos. A API vigente e os identificadores das skills existentes permanecem válidos.

| Estrutura | Campos mínimos e validade |
| --- | --- |
| Descritor versionado do catálogo | ID estável, revisão de origem, hash do conteúdo adaptado, procedência, licença revisada, papéis ou capacidades, operações, tecnologias exigidas e incompatibilidades, ferramentas opcionais ou obrigatórias, recursos relativos e respectivos tamanhos. Campos ausentes significam desconhecido. |
| Evidência do projeto | Domínio, `targetKey`, identidade do checkout, revisão ou impressão dos manifestos, caminho relativo do módulo, tipo de sinal, versão comprovada ou desconhecida e indicação de leitura parcial. Não guardar conteúdo de código no índice. |
| Capacidades observadas | Host e sessão de execução, perfil, agente, resultado disponível, ausente ou desconhecido, fonte e validade. Separar autorização do perfil, ferramenta cadastrada e operação efetivamente disponível. |
| Sugestão | ID e hash, origem, evidência determinante, incompatibilidade ou pré-requisito pendente, escopo e versão do seletor. Distinguir o que já foi escolhido daquilo que pode ser acrescentado. |
| Seleção efetiva | Lista ordenada, motivo de inclusão, origem e hash de cada item, revisão do domínio e versão do catálogo. Em modo assistido, a seleção é exatamente a que o fluxo atual produziria. |

1. Aplicar política e escopo atuais. Uma escolha manual não amplia rede, comandos, escrita, caminhos, memória, MCP ou autoridade para delegar e publicar.
2. Resolver as escolhas explícitas com `skillsForTarget` e o conteúdo com precedência do domínio. Preservar inclusive uma skill que o seletor não reconheça. Falha na leitura de um item escolhido exige diagnóstico, sem substituição silenciosa.
3. Para recomendações novas, eliminar incompatibilidades e respeitar recusas. Restringir por operação, papel e módulo. Uma tag genérica, uma coincidência em descrição ou um binário instalado não satisfazem um requisito de framework.
4. Ordenar as candidatas elegíveis por correspondência explícita com a operação e evidências específicas. Desempatar pelo ID. Na dúvida, exibir a busca manual. Uma justificativa deve apontar o sinal concreto, sem transformar texto de manifesto em instrução.
5. Adicionar somente após escolha consciente e dentro dos limites. Uma recomendação nunca desloca uma skill existente. Falha de uma integração opcional mantém o procedimento geral. Falta de uma capacidade indispensável impede só a etapa dependente, conforme as rotas atuais.

## 4. Arquitetura das fontes e caminho até o worker

### E1. Adaptador da primeira fonte externa

Separar a leitura da origem da decisão sobre uso. Implementar o adaptador ECC em um módulo próprio. Concentrar no núcleo os limites de leitura, a validação, a gestão de versões, a política e a seleção. Incluir os módulos e as fixtures necessárias na validação de [pacote.py](../../../scripts/pacote.py), sem distribuir as fixtures de teste no ZIP.

| Responsável proposto | Contrato | O que não pode fazer |
| --- | --- | --- |
| Registro de fontes | Listar ID estável, tipo, formato suportado, versão do adaptador e capacidades de consulta. Reservar `legion`, `domain` e `ecc`. | Carregar código de uma URL, do repositório de trabalho ou de um manifesto importado. |
| Transporte | Obter um snapshot local ou uma revisão remota autorizada. Resolver tag ou branch uma única vez para o commit exato e registrar origem e integridade. | Ler configurações privadas do desenvolvedor, transmitir prompts ou enviar nomes de projeto à fonte. |
| Adaptador ECC | Inventariar caminhos reconhecidos, ler um item da revisão fixada e traduzir metadados e dependências para o formato comum. Devolver dados, avisos e diagnósticos. | Instalar o ECC, iniciar processos, editar o domínio ou aprovar conteúdo. |
| Catálogo e política do Legion | Validar e indexar entradas por origem. Produzir comparação, seleção e recibos vinculados à equipe. | Autorizar ferramentas por texto do conteúdo ou por confiança no nome da fonte. |
| Preparação do worker | Consumir a seleção já resolvida, conferir bytes e permissões e montar o briefing no contexto privado da tentativa. | Consultar o GitHub, baixar uma versão nova ou resolver um alias ambíguo durante o despacho. |

**Contrato de extensão.** Para adicionar uma fonte, registrar um adaptador revisado com operações de identificação de revisão, inventário paginado, leitura por ID e normalização. Todos aceitam cancelamento, sinalizam resultado parcial e distinguem versão incompatível, item indisponível e falha transitória. Um pacote local pode não oferecer consulta remota. Validar com uma fonte de teste com layout diferente do ECC e um ID homônimo. O painel, o seletor e o worker não devem consultar caminhos exclusivos do ECC.

**Primeira referência reproduzível.** Usar [ECC 2.2.3 em 88e768f](https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31) para comparar com o inventário das 329 skills. A validação local anterior aceitou 286 Markdown e bloqueou 43 por padrões de credencial. Esses resultados não certificam conteúdo nem determinam quantos itens serão publicados. Na CI regular usar pequenas fixtures sintéticas. Em uma prova de integração separada, comparar os caminhos e blobs reais contra o inventário fixado. Revisões futuras podem ter outras quantidades.

### E2. Catálogo unificado e tipos de conteúdo

| Superfície do ECC | Tratamento no Legion | Primeira disponibilidade |
| --- | --- | --- |
| [Skills](https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31/skills) | Texto revisado e referências declaradas. Começar por um procedimento autocontido e um exemplo bloqueado. | Inventário em I1, prévia em I3, uso em I5. |
| [Agentes](https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31/agents) | Extrair especializações como listas de verificação para papéis escolhidos. Ignorar modelo, permissões, ferramentas e delegação da origem. | Descritores em I1. Adaptações individuais após validar o piloto de skills. |
| [Regras](https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31/rules) | Recomendações condicionais. Conflitos com o projeto ou as políticas vigentes ficam visíveis e impedem ativação automática. | Prévia em I3. Associação explícita em I5. |
| [Comandos](https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31/commands) | Procedimentos textuais revisados. Não registrar comandos de terminal ou atalhos vindos do repositório. | Avaliar caso a caso em E5. |
| Hooks, avaliações e orçamento de contexto | Traduzir métodos em verificações nativas, testes do seletor e limites do briefing. | E5. Sem execução de hooks externos. |
| Instincts e aprendizado contínuo | Propostas locais de melhoria com evidências, autorização e escopo. | E6 opcional. Sem observador de sessão do ECC. |

**Identidade.** Chave lógica composta por `sourceId`, tipo e ID de origem. Versão identificada por revisão imutável, versão do adaptador e hashes do original, da adaptação e dos recursos. Nomes são apenas para exibição. Manter referências externas separadas dos nomes legados de `profile.skills` e `projectSkills`. Não concatenar IDs externos em campos existentes, criar overrides automaticamente ou buscar um item por semelhança de nome.

**Estados independentes.** Um item pode estar catalogado, bloqueado ou revisado. A equipe pode aprovar uma versão revisada para uso e, separadamente, vinculá-la a um alvo e perfil. Sincronizar ou aprovar uma versão não seleciona a skill. Registrar evidência e motivo em cada bloqueio. Não oferecer ativação quando a licença ou a procedência estiver pendente, houver dependência sem suporte, conteúdo dinâmico não revisado ou violação das validações atuais. Tratar o Markdown como entrada não confiável inclusive na prévia. Exibir como texto, sem buscar imagens externas ou executar HTML.

**Conteúdo personalizado.** Uma adaptação local mantém vínculo com a revisão de origem e hash próprio. Comparar original anterior, versão local e novo original. Se houver edição dos dois lados, exigir resolução manual. Se a equipe destacar uma cópia para editar como skill do domínio, preservar o texto e desligar atualizações dessa cópia. Um item removido na origem não apaga a versão já usada.

### E3. Sincronização e interface de revisão

Em **Equipe → Biblioteca → Fontes**, mostrar Legion, Personalizadas e ECC. O ECC vem registrado e desligado. Oferecer importar pacote local, consultar atualizações, comparar, aprovar versão, fixar, desvincular, desabilitar e reverter. Mostrar última consulta concluída, revisão candidata e ativa por escopo, mudanças nos requisitos, licenças, recursos e perfis afetados. Uma interrupção preserva os dados locais, com mensagem recuperável. Disponibilizar os controles apenas na fase em que produzirem efeito seguro.

1. **Consulta explícita.** Aceitar snapshot local sem rede ou consulta ao repositório oficial autorizado. Não presumir que a permissão de rede de um worker autorize sincronização ou vice-versa. Na ausência de autorização ou transporte suportado, disponibilizar importação local. Sem consulta automática na abertura do painel, no chat ou no início da entrega.
2. **Preparação isolada.** Copiar em área temporária privada. Fixar limites de bytes transferidos e expandidos, número de entradas, tamanho de recurso e duração antes de aceitar arquivo externo. Validar o destino de redirecionamentos, repositório e revisão. Rejeitar arquivos especiais, links, caminhos ambíguos ou fora da raiz, colisões por caixa e normalização, duplicatas e índices truncados. Um hash prova integridade do conteúdo comparado. A confiança na origem requer procedência validada.
3. **Comparação.** Classificar itens novos, alterados, removidos, bloqueados e sem mudança. Mostrar a diferença de conteúdo e capacidades antes da aprovação. Mudança em arquivo auxiliar também muda a versão. A equipe pode aceitar um item e manter os demais fixados.
4. **Publicação local do índice.** Indexar fora da transação. Consolidar leituras simultâneas do mesmo domínio, fonte e revisão. Limitar paralelismo por host, respeitar cancelamento, timeout e prazo de nova consulta informado pela origem. Publicar uma geração completa por operação atômica com conferência da geração anterior. Uma resposta atrasada nunca substitui a mais recente. Falha de transporte ou índice incompleto preserva a última geração válida. Itens individuais incompatíveis ficam bloqueados com motivo.
5. **Ativação após I4.** Confirmar escopo, hash revisado e revisão esperada do domínio. Persistir o efeito e o recibo juntos. Repetir a mesma chave e o mesmo pedido retorna o resultado anterior. Mesma chave com conteúdo diferente ou prévia desatualizada gera conflito. O coordenador consulta o recibo após perder a resposta. Reverter publica uma nova seleção que aponta para conteúdo já validado.

**Desabilitar e revogar têm efeitos diferentes.** Desabilitar interrompe consultas e novas recomendações. Exibir os vínculos existentes e permitir recuperar uma versão aprovada offline. Para retirar o item de novas entregas, desvincular explicitamente. Uma revogação de segurança impede novos despachos inclusive de versões fixadas. Usar o mecanismo atual de parada e reconciliação para tentativas ativas, sem apagar provas ou escolher um substituto.

### E4. Seleção contextual e custo

Usar o mesmo seletor para origens nativas, personalizadas e externas. Eliminar antes do ranqueamento as candidatas externas que a equipe não habilitou, que conflitem com o módulo ou estejam bloqueadas. Na prévia, separar sugestão de catálogo e conteúdo aprovado para uso. O motivo deve apontar evidência local, versão, origem e custo adicional em bytes. Conferir quantidade e tamanho depois de combinar todas as origens.

No primeiro piloto usar critérios determinísticos, sem chamada a modelo adicional. Só introduzir busca ponderada ou outra forma de ranqueamento se o corpus revelar lacunas e a comparação demonstrar ganho. Não fazer leitura integral do catálogo por etapa. Registrar latência de consulta local, tempo de sincronização fora da entrega, tamanho do índice, filas e acertos de cache separadamente.

### E5. Verificação e avaliação nativas

Mapear uma necessidade de verificação a uma capacidade já existente em [checks.mjs](../../../plugin/checks.mjs) e [requirements.mjs](../../../plugin/requirements.mjs). Antes da execução, verificar disponibilidade e autorização. Após a execução, registrar a revisão, o comando aprovado pelo projeto, o resultado e o critério atendido. Uma recomendação de hook do ECC nunca cria comandos automaticamente. Eventos repetidos não repetem efeitos já registrados. Reaproveitar resultados somente quando coincidirem revisão, critério e configuração da verificação.

Avaliar separadamente qualidade do seletor e qualidade da entrega. Usar fixtures para simular ferramentas indisponíveis sem chamadas reais, comparar o modo legado e o novo com o mesmo catálogo e preservar uma amostra reservada. O aceite do trabalho continua sob responsabilidade do Legion, QA, Reviewer e usuário de acordo com a rota.

### E6. Aprendizado com consentimento

Propor uma melhoria apenas a partir de feedback deliberado ou correção aceita. Guardar a referência à evidência, a proposta resumida, domínio, alvo, módulo e perfil aplicáveis, origem, versão e estado de aprovação. Oferecer revisar, rejeitar, editar, revogar e excluir. Não capturar conversas, segredos ou saídas brutas. Nenhum envio ao ECC. Não promover padrões automaticamente entre projetos ou equipes.

Manter propostas separadas de `store.memories`. Antes de permitir uso no briefing, implementar uma leitura com isolamento de escopo e revogação, preservando a semântica das memórias legadas. Desabilitar o recurso não deve apagar decisões ou mudar os demais componentes.

## 5. Incrementos de implementação

### I0. Fixar a linha de base e a prova de compatibilidade

**Dependência** — nenhuma. Trabalhar em cópias descartáveis com dados sintéticos.

- Ampliar [compatibility.test.mjs](../../../scripts/compatibility.test.mjs), [skill-suggestions.test.mjs](../../../scripts/skill-suggestions.test.mjs), [providers.test.mjs](../../../scripts/providers.test.mjs) e [selection.test.mjs](../../../scripts/selection.test.mjs). Criar fixtures de sete e oito perfis, perfil adicional, equipe com projetos desvinculados, vínculo HTTP ou stdio, histórico, rascunho e override homônimo.
- Capturar revisão, hash de domínio, seleção por alvo, arquivos gerenciados e briefing normalizado sem IDs aleatórios, caminhos temporários ou tokens. Rodar abrir, consultar, cancelar e reiniciar. Comparar antes e depois na mesma versão das skills.
- Preparar casos diretos, paráfrases em idiomas diferentes, negações, tecnologias homônimas, tarefas sem skill útil e casos reservados. Incluir testes com idioma de interface diferente do idioma do pedido.

**Saída** — identificar quais falhas já existem e obter resultados reproduzíveis para o modo legado. O primeiro incremento não altera produção.

### I1. Catalogar conteúdo e dependências sem executar fontes externas

**Depende de I0.** Afeta `domains.mjs`, `profiles.mjs`, um módulo de catálogo em `plugin/` e a validação do ZIP.

- Começar pelas 40 skills locais e pelo adaptador ECC de E1. Gerar o catálogo de E2 com metadados normalizados. O CSV do levantamento serve para conferir a revisão de referência, sem virar uma dependência do runtime. Cada adaptação nova entra com origem fixada, aviso aplicável, revisão dos exemplos e dependências explícitas. Rejeitar instruções de instalação automática, interpolação executável e concessões embutidas.
- Gerar metadados do pacote na construção, com registro legível pelo plugin e teste de inclusão no ZIP. Ler os textos somente para abrir uma versão ou preparar um worker. Isolar o índice de overrides por domínio e revisão. Uma skill personalizada sem descritor continua acessível manualmente.
- Validar IDs, encoding, credenciais, tamanho em bytes e recursos. Rejeitar caminhos absolutos, travessia, links e referências ausentes. Aceitar a estrutura histórica no fluxo legado. Na ausência do índice, usar a biblioteca atual e avisar que a sugestão avançada está indisponível.

**Saída** — biblioteca e importação manual preservadas, sem consultas externas durante a abertura. Um índice de outra versão não é usado. Validar o pacote extraído, incluindo recursos de `diagram-design` e `legion-pull-request`.

### I2. Descobrir módulo e ambiente com isolamento

**Depende de I0. Pode avançar em paralelo com I1** com arquivos de teste distintos.

- Evoluir `detectStack` e o handler `projectStack` mantendo `tags` e `partial`. Acrescentar origem relativa por sinal. Preservar profundidade 4, 128 diretórios, 4.096 entradas, 96 manifestos e 128 KiB por manifesto. Não executar scripts, comandos de terceiros ou chamadas de rede durante a descoberta.
- Associar um arquivo ao manifesto ancestral mais próximo reconhecido. Usar relação de workspace declarada para dependências compartilhadas. Sem caminho confiável, limitar a sugestão ao projeto. Em tarefas que abrangem vários módulos, separar as recomendações por origem. Nunca fazer uma união indiscriminada das tecnologias.
- Reutilizar `targets.mjs`, `environment.mjs` e as verificações existentes do Orca. Descoberta no editor é preliminar. No despacho revalidar o alvo e as capacidades observáveis naquela sessão. Se o provedor só revelar uma ferramenta depois do início, registrar estado desconhecido até a confirmação.
- Compartilhar uma leitura em andamento só para a mesma identidade e revisão. Cancelar buscas obsoletas e ignorar o resultado se a equipe, o perfil, o projeto, o checkout ou a geração mudar. Não cachear credenciais, argumentos sensíveis ou dados do proprietário da máquina.

**Saída** — duas abas, duas equipes com o mesmo alias e dois módulos com ferramentas divergentes não misturam resultados. Cancelamento, arquivos inválidos e inventário parcial preservam configurações e permitem atualizar novamente.

### I3. Oferecer sugestões explicáveis e opcionais

**Depende de I1 e I2.** Disponibilizar E3 e E4 em prévia. O primeiro piloto permite importar, sincronizar e comparar conteúdo externo sem associá-lo a uma etapa ou alterar o briefing. A disponibilização dos controles de aprovação e vínculo depende de I4.

- Implementar uma função determinística em `skill-suggestions.mjs`. Comparar com o seletor antigo sobre o corpus do I0. Em modo de avaliação, calcular as duas saídas sem mudar o resultado mostrado ou o briefing.
- Em `profile-editor.mjs` e `platform.mjs`, reaproveitar Equipe → Perfis → Skills. Mostrar a origem e o motivo da sugestão, o projeto afetado, a diferença da seleção e as limitações. Preservar escolha compartilhada, busca manual, comparação, rascunho, descarte, histórico e restauração. Cobrir traduções nos idiomas suportados.
- Propor um controle por equipe em preferências locais do Legion, inicialmente desligado. Chave ausente usa o fluxo atual. Persistir pelo mecanismo de preferências fora do corpo histórico do perfil. Invalidar a prévia ao trocar de revisão. Uma alteração explícita das skills nativas ou do domínio usa `saveDomain` com revisão esperada e `requestId`. Dois salvamentos concorrentes não podem se sobrescrever.
- Até haver suporte de contexto por etapa, o editor só salva o escopo que existe hoje, comum ou por projeto. Em monorepos, mostrar claramente que salvar por projeto afeta todos os módulos desse alvo. Uma recomendação exclusiva de módulo permanece informativa quando o escopo seria amplo demais.

**Saída** — ativar a sugestão, recusá-la ou desligá-la não modifica o domínio. Salvar uma associação legada altera só a lista escolhida. Os itens externos ficam restritos à prévia. Nenhum botão instala dependências, concede MCP ou inicia modelo. Os três falsos positivos conhecidos deixam de ser sugeridos.

### I4. Fixar conteúdo e recursos da entrega antes de automatizar

**Depende de I1 e I0.** Implementar o armazenamento de versões e homologar separadamente do editor. A ativação de vínculos externos também depende de I3 e da barreira da seção 6.

- Vincular na criação da entrega um manifesto imutável com as versões elegíveis para os perfis e alvos daquela revisão. Fixar somente os itens selecionados ou autorizados como candidatos para aquela entrega, sem copiar o catálogo inteiro. Para entregas anteriores sem manifesto, manter o fluxo legado e exigir drenagem antes da troca de pacote se houver trabalho pendente que dependa dele.
- Validar e preparar arquivos em área privada, com limites explícitos de bytes e quantidade por conjunto definidos pelo inventário e testes de carga. Publicar por renomeação atômica no mesmo volume. Separar raízes de domínio. Overrides de Markdown não ganham scripts de uma skill homônima. Arquivos auxiliares declarados ficam na estrutura relativa esperada. A presença de um script não autoriza execução.
- Fazer leitura, cópia e cálculo de hashes fora da transação SQLite. Na transação curta de vinculação, validar versão da entrega, identidade do alvo, revisão e política vigente. Duas tentativas de vincular o mesmo manifesto convergem. Uma divergência exige recarregar o estado. A exclusão de órfãos deve respeitar tentativas vivas, retenção e histórico necessário.
- Guardar por etapa a seleção efetiva antes de `task-create`. Reutilizar conteúdo e ordem em retomadas. Conferir novamente autorização e checkout em `startWorker`. Uma revogação interrompe a operação correspondente. Integridade inválida impede o despacho e permite restaurar os mesmos bytes. Não buscar a última versão como substituta.
- Manter o contrato v1 de observação e limpeza se o novo recurso puder ficar no coordenador. A fronteira de 8 KiB continua definindo a forma de entrega. Não elevar os limites de 64 KiB por arquivo e 256 KiB agregados. Incluir resumo com origem e caminho válido para referências relativas. Validar o acesso do worker na sessão real.

**Saída** — atualizar a biblioteca entre tentativas e reiniciar o processo conserva os hashes das etapas fixadas. Queda antes e depois do vínculo, perda de confirmação de criação da Task e encerramento incerto não criam despacho duplicado. Os caminhos de recuperação de [recovery.mjs](../../../plugin/recovery.mjs) continuam válidos.

### I5. Sugerir por tarefa e avaliar expansão

**Depende de I3 e I4.** Habilitar a aprovação e a associação de E3, a seleção local de E4 e as verificações de E5 em uma equipe de teste. No primeiro corte aceitar apenas skills autocontidas revisadas em Markdown. Liberar recursos auxiliares e outros tipos de conteúdo em incrementos separados, após provar materialização, escopo e revogação no worker real.

- Usar operação, critérios e módulos do plano aprovado. A versão inicial apenas destaca procedimentos já escolhidos. Qualquer acréscimo temporário exige consentimento específico com escopo e versão. Se a interface ainda não representar esse consentimento, conservar apenas a prévia. Não alterar o grafo, as aprovações nem as escolhas permanentes.
- Se a tarefa mudar de escopo, invalidar a prévia afetada e seguir a política de revisão do plano. Uma nova versão de catálogo vale para entregas novas. Resolver manualmente o caso de uma nova etapa que necessite de conteúdo ausente do manifesto.
- Testar leitura, planejamento e entrega, inclusive trabalhos paralelos, orientação durante a execução, revisão independente, correção, reabertura, publicação e recuperação. Garantir que o contexto adicional não leve o relato do autor aos verificadores independentes.
- Não executar o instalador do ECC, trocar modelos ou transformar feedback em instrução. I6 trata propostas revisadas separadamente.

**Saída** — demonstrar a entrega de ponta a ponta da abertura deste documento, com o hash do item ECC no manifesto da etapa e conteúdo conferido no worker. Repetir a tentativa sem rede e comprovar que a atualização de uma equipe não muda outra. O modo manual permanece suportado.

### I6. Avaliar propostas de aprendizado por escopo

**Depende de I5.** Implementar E6 em um incremento próprio. A preferência começa desligada. Usar recomendações revisadas com histórico, sem reconfigurar perfis ou alimentar memórias automaticamente. Validar revogação, exclusão de equipe e retenção antes de habilitar o primeiro domínio.

**Saída** — uma proposta aprovada para um módulo não aparece em outro, mesmo com nomes ou repositórios semelhantes. Uma proposta rejeitada não volta como instrução. Uma entrega em retomada respeita revogações.

## 6. Migração, implantação e recuperação

### Registros e versão de leitura

| Dado proposto | Chave ou vínculo | Ciclo de vida |
| --- | --- | --- |
| Preferência e índice de prévia em I3 | Domínio, fonte, versão do adaptador e geração | Descartável e reconstruível. A ausência de preferência significa desligado. Não editar o registro de perfil para salvar preferências. |
| Aprovação de conteúdo em I4 | Domínio, identidade da fonte e do item, revisão e hashes | Histórico imutável com autor, instante e recibo. Não usar o índice descartável como único repositório dos bytes aprovados. |
| Vínculo externo em I4 e I5 | Domínio, versão da seleção, `targetKey`, módulo quando aplicável, ID do perfil e versão aprovada | Gravar em estrutura separada e versionada. Referenciar a versão da seleção no registro de entrega. Um alvo retirado mantém o histórico inativo e não transmite vínculos por alias. |
| Conteúdo da entrega em I4 | Domínio, entrega, etapa, revisão do domínio, seleção, hashes e ordem | Fixar os candidatos permitidos na criação da entrega e a lista usada antes do despacho. Não remover bytes ainda necessários para histórico, tentativa ou recuperação. |
| Proposta em I6 | Domínio, projeto, módulo, perfil, versão e evidência | Separada da memória atual. Remoção ou revogação impede uso futuro. |

A edição de vínculos exige conferir a revisão do domínio e a versão da seleção externa na mesma transação. A restauração de um perfil antigo mostra a seleção externa separadamente, sem reativar uma associação revogada. Exportações portáteis não devem conter autorizações, caminhos locais ou segredos. Na importação, referências externas exigem correspondência de origem e hash e nova autorização no destino.

### Implantação por etapa

| Momento | Ativação e dados | Como recuar |
| --- | --- | --- |
| Conteúdo 1.0.15 | Sem mudança de esquema. Validar referências, drenar ou reconciliar trabalhos que dependam do pacote anterior e preservar cópias personalizadas. | Voltar aos arquivos do pacote anterior em janela segura. Reverter cópias gerenciadas apenas após comparar o conteúdo atual com o aplicado. |
| I0 a I3 | Sem regravação automática de domínios. Preferência desligada por padrão. Uma associação por projeto usa o envelope já existente e exige leitor compatível. | Desligar a sugestão. Manter associações explicitamente salvas. Para desfazer uma delas, publicar uma revisão específica após comparar alterações posteriores. |
| I4, antes da primeira gravação | Propor armazenamento próprio dos vínculos por entrega. Validar leitura cruzada com a versão anterior. Um coordenador antigo que ignore o vínculo pode usar bytes incorretos. Exigir barreira de escrita e leitores compatíveis antes de habilitar esse formato. | Antes da ativação persistente, manter o leitor antigo. Depois dela, desligar novas adesões e preservar o leitor capaz de concluir trabalhos já vinculados. |
| I5 | Primeiro uma equipe descartável, depois uma equipe voluntária. Expandir por configuração explícita e acompanhar erros por versão. | Voltar à prévia ou ao modo manual. Não recalcular tentativas já fixadas nem restaurar uma base inteira para desfazer sugestões. |
| I6 | Adesão independente ao aprendizado revisado. | Suspender sugestões de aprendizado e preservar a memória legada e o histórico. |

**Barreira de compatibilidade do I4.** Antes de alterar o esquema, testar em cópia com conexões antigas abertas. Suspender admissões, reconciliar claims, publicações e tentativas incertas, realizar backup consistente via API SQLite com WAL e dos arquivos vinculados, conferir recuperação em outra pasta e atualizar todos os coordenadores. A primeira gravação requer habilitação explícita e migração transacional. Não reutilizar o formato v2 para esconder semântica incompatível. Se não for possível impedir um escritor antigo de disparar antes da verificação, manter I4 desabilitado até encerrar os processos antigos e validar o bloqueio. Não reduzir `user_version` manualmente.

**Falha após migração.** Preferir correção com leitor compatível. Para voltar a um binário incompatível, paralisar novos despachos, preservar o estado posterior, restaurar a cópia compatível em outro local e reconciliar recibos e efeitos externos antes de trocar os dados. Não reaplicar aprovações, mensagens, commits ou publicações de resultado incerto. Validar também a exclusão de equipe, sem apagar arquivos de outra equipe.

## 7. Validação e critérios de avanço

| Cenário | Prova mínima antes de liberar |
| --- | --- |
| Adaptadores e integridade | ECC e fonte sintética passam pelos mesmos testes de inventário, normalização e revisão. Cobrir arquivo com link, recurso ausente, licença pendente, hash divergente, formato desconhecido, colisão de ID e conteúdo com instrução de instalação. Nenhum gera execução ou privilégio. |
| Sincronização | Sem conexão, limite de requisições, timeout, cancelamento, duas consultas simultâneas e resposta fora de ordem. Conferir geração ativa antes e depois. Uma carga parcial não remove itens da versão aprovada. |
| Aprovação e reversão | Aprovar somente um item, manter outro fixado, alterar recurso auxiliar, editar uma cópia local, remover o item upstream e voltar à versão anterior. Verificar que nenhuma tentativa em andamento muda de bytes. |
| Extensibilidade | Registrar um adaptador de teste com revisão e layout próprios. Nenhum tratamento especial por fonte no seletor, no editor ou na preparação do worker. |
| Equipes antigas e customizadas | Hashes, IDs, modelos, permissões, MCPs, rotas, SOUL, memória, overrides, histórico e rascunhos inalterados em operações de consulta. Importação e restauração cobertas em cópia descartável. |
| Seleção e configuração | Mesma entrada gera a mesma ordem. Cobrir palavras ambíguas, ausência de sinais, negações, múltiplas tecnologias, caminhos com espaços, stack inédita, projeto só de documentação e módulo removido. |
| Ambientes distintos | Mesma tarefa com ferramenta disponível em A e ausente em B. Validar fallback autorizado e impedimento quando obrigatório. Incluir um agente fora dos padrões, sem MCP e sem conectividade externa. |
| Concorrência | Alternar projetos durante leitura, duas edições da mesma revisão, duas entregas em equipes distintas e duas tentativas após reinício. Sem troca de escopo, gravação perdida ou sessão extra. |
| Falhas | Índice inválido, limite de leitura, hash incorreto, recurso ausente, falta de espaço, queda durante cópia, revogação, conflito de versão, cancelamento e resposta tardia do Orca. Confirmar limpeza e possibilidade de retomada. |
| Fluxo completo no Orca | Abrir instalação isolada, conferir setup e perfis no painel, iniciar no chat e pelo painel, conferir vínculo com o mesmo item, provas, aprovação, correção e retomada. Simular publicação em repositório de teste sem publicar externamente. Registrar separadamente CI, sessão real e aceite humano. |

**Medições.** Usar o [benchmark controlado](../../benchmark.md) com 10 a 20 tarefas pareadas, mesmos modelos, bases, esforço e limites. Medir acerto entre as primeiras sugestões, abstenção correta, erros de seleção e aprovações nos testes ocultos. Para múltiplos repositórios, testar o conjunto de SHAs. Registrar duração de descoberta e preparação com índice frio e quente, percentis quando a amostra permitir, bytes do briefing e dos anexos, espera por vaga, retentativas, verificações pendentes e entregas aceitas por tempo sob concorrência equivalente. O tamanho do texto não mede tokens. Dados indisponíveis ficam ausentes. Não coletar prompts, nomes privados, caminhos absolutos ou conteúdo de ferramentas na telemetria.

**Critério de decisão.** Bloquear avanço diante de qualquer alteração involuntária de configuração, vazamento entre escopos, novo privilégio, despacho duplicado, perda de revisão ou regressão no modo legado. Antes do piloto, registrar a faixa de variação da linha de base e definir a tolerância de latência e throughput com a equipe. Expandir apenas com ganho reproduzível na seleção ou no aceite, dentro dos limites acordados. Resultado inconclusivo mantém o recurso opcional.

### Evidência exigida para cada piloto

- **Prévia, I0 a I3.** Guardar o relatório de paridade do modo legado, a comparação dos dois adaptadores, os resultados de seleção e a prova de que abrir o painel e despachar uma tarefa não consultam a origem. Uma atualização explícita pode usar rede autorizada.
- **Execução, I4 e I5.** Guardar uma restauração testada, o ensaio com escritor antigo, o recibo de ativação, os hashes em uma retomada e a prova no Orca de que o worker recebeu a versão aprovada. Validar o painel em todos os idiomas já atendidos. Registrar separadamente testes locais, CI e validação real.
- **Aprendizado, I6.** Demonstrar consentimento, isolamento e revogação. Nenhuma falha desse recurso impede o uso de uma skill aprovada por outro fluxo.

**Decisões ainda abertas.** O primeiro piloto pode começar com I0 a I3. A persistência de I4 exige validar a barreira contra versões antigas e o custo de retenção. A inclusão sem confirmação individual não faz parte deste plano.
