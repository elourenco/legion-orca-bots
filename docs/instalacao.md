# Pacote portátil e acessos

[Legion](../README.md) · [Plugin](plugin.md) · [Equipe](equipe.md) · [Orquestração](orquestracao.md) · **Pacote portátil** · [Publicação](publicacao.md)

Use este guia para instalar os perfis diretamente pelo terminal. Para instalar o painel na lateral do Orca, consulte o [guia do plugin](plugin.md#instalação).

Baixe e extraia o ZIP da [última versão](https://github.com/elourenco/legion-orca-bots/releases/latest). Abra [Referencia.html](../Referencia.html) para consultar os perfis offline. Os comandos abaixo partem da raiz do pacote extraído.

A configuração de referência do pacote portátil usa Orca 1.4.310 no macOS. Para executar o [instalador](../instalar.py), basta Python 3.9 ou superior, sem dependências extras. Use um provedor que consiga responder no seu Orca. Os exemplos usam a CLI `orca` do macOS. Se o executável tiver outro nome, use o indicado pela instalação. Com RTK, use `rtk proxy` antes do comando. Sem ele, execute o comando diretamente se o projeto permitir.

## 1. Personalize os perfis

Na raiz do projeto, edite o bloco `config` em [config.json](../config.json). Todos os valores devem ser textos preenchidos, sem quebras de linha.

| Campo | Valor esperado |
| --- | --- |
| `pessoa`, `grupo` | Nome de quem aprova o trabalho e nome do grupo no Orca. |
| `projeto`, `workspace` | Nome do projeto e pasta local dos repositórios. O instalador expande `~`. |
| `organizacao`, `prefixo` | Organização no GitHub e prefixo das novas branches, como `feature/`. |
| `ui`, `automacao` | Nomes dos repositórios da interface e dos testes de ponta a ponta. |
| `comunicacao` | Orientação comum para respostas a pessoas e repasses entre bots. O instalador substitui `{{comunicacao}}` em cada Alma. |

Se o projeto não tiver uma suíte separada, informe o repositório que contém os testes em `automacao`. O [QA Engineer](../bots/qa-engineer/SOUL.md) segue o runner do projeto. Cypress é um exemplo. Se usar `--workspace` para substituir a pasta na linha de comando, repita a opção na simulação, aplicação e verificação.

Para experimentar um único perfil, use uma pasta nova. Este comando dispensa o cadastro no Orca.

```sh
python3 instalar.py --bot "QA Engineer" --gerar meus-perfis
```

O [formulário offline](../Referencia.html) contém uma cópia dos dados e prompts. Ele não lê nem grava o arquivo `config.json`. Para manter a página alinhada ao pacote, atualize também o objeto `data` no HTML quando mudar os perfis.

## 2. Escolha o provedor e cadastre os bots

Comece pelo [Orchestrator](#comece-com-o-orchestrator). Se ele ainda não responder, confira o login do provedor no Orca. Selecione um modelo disponível e abra uma conversa nova. Sem a CLI, faça essa conferência na interface.

No computador que executa os bots, consulte o catálogo. Substitua `codex` por um ID retornado pelo primeiro comando.

```sh
orca agent installed --json
orca agent models --agent codex --json
```

A primeira consulta lista as CLIs instaladas. A segunda pode abrir uma sessão temporária para descobrir modelos. Confira `id`, `efforts` e `defaultEffort` quando disponíveis. Use o padrão se o modelo não aceitar o esforço sugerido. Uma resposta no chat confirma que o provedor funciona para aquele bot. Acesso aos repositórios e conectores exige testes separados.

### Configuração de referência

Crie os bots na interface com os nomes exatos da tabela. Outra opção é abrir **Como cadastrar no Orca** na página offline e pedir a um bot existente que execute a proposta `bot create --offer`. Confira e aceite cada cartão. Para trabalhar em grupo, reúna os bots no grupo definido em `grupo`. O Product Designer é opcional. Em equipes já instaladas, preserve as personalizações e cadastre o oitavo perfil para delegar decisões de UX/UI.

| Nome | Agente | Modelo de referência | Esforço |
| --- | --- | --- | --- |
| Orchestrator | Claude | `claude-opus-5-5` | medium |
| Researcher | Antigravity | `gemini-4-neon` | medium |
| Product Designer | Codex | `gpt-6.2-sol` | medium |
| Planner | Codex | `gpt-6.3-astra` | high |
| Developer | Codex | `gpt-6.2-sol` | medium |
| Technical Writer | Antigravity | `gemini-4-neon` | medium |
| QA Engineer | Antigravity | `gemini-4-neon` | medium |
| Reviewer | Claude | `claude-opus-5-5` | high |

Em entregas com vários repositórios, o Orchestrator coordena as dependências e o Technical Writer confere os contratos e as versões de cada componente. O esforço médio é o ponto de partida para os dois. Em uma execução isolada e autorizada, considere esforço alto para coordenar uma mudança crítica ou validar cenários de concorrência e recuperação. O roteador calcula as etapas e o paralelismo. Ele não troca o modelo nem o esforço dos bots.

Se o modelo não estiver disponível, escolha outro no Orca. O instalador preserva o agente local. Ele procura o campo `name` em cada `bot.json` e exige um ID. Nomes duplicados entre os registros selecionados interrompem a operação.

Para usar um único provedor, selecione o mesmo agente nos cadastros. Na cópia local de `config.json`, ajuste `agente` em cada entrada de `bots` para o ID desse provedor. Use `null` em `modelo` e `esforco` para indicar os padrões do agente. Se quiser começar sem MCPs, defina `mcp` como `[]` e mantenha `herdar_mcp` como `false`. Confira a herança e as permissões no Orca. Esses campos descrevem a configuração esperada para o diagnóstico.

O instalador gera a tabela de provedores, modelos, esforços, skills e MCPs em `skills/legion-orchestrator/diagnostico.md` no perfil do Orchestrator, mesmo na instalação individual. Para atualizar a referência sem substituir as Almas, simule a instalação com `python3 instalar.py --skill legion-orchestrator` na cópia personalizada do grupo e confira as diferenças antes de aplicar. Para mudar os padrões de execução, use `orca bot set` com o nome exato do bot, como nos exemplos da seção 4.

### Comece com o Orchestrator

Para instalar apenas o coordenador, crie um bot chamado `Orchestrator` no Orca, confirme o provedor e personalize o `config.json`. Feche o Orca. Execute primeiro a simulação e confira o que será substituído. Incorpore as personalizações ao pacote antes de aplicar.

```sh
python3 instalar.py --bot Orchestrator
python3 instalar.py --bot Orchestrator --aplicar
python3 instalar.py --bot Orchestrator --verificar
```

Reabra o Orca e peça o [diagnóstico da equipe](equipe.md#comece-com-o-orchestrator). Quando decidir instalar o restante do grupo, siga a próxima seção.

## 3. Simule, aplique e confira

Liste os bots com o Orca aberto. Execute o instalador sem argumentos para ver os arquivos que mudariam e os cadastros ausentes.

```sh
orca bot list --json
python3 instalar.py
```

A raiz padrão é `~/.orca/bots`. Para usar outro diretório, passe `--raiz "/caminho/dos/bots"` em todas as chamadas de instalação. Para limitar a operação, acrescente `--bot "QA Engineer"` em cada etapa.

Feche o Orca antes de aplicar. Se faltar um cadastro obrigatório, a aplicação para antes de gravar. Na instalação geral, a ausência do Product Designer gera um aviso e os demais perfis seguem normalmente. A seleção explícita com `--bot "Product Designer"` exige o cadastro para aplicar ou verificar. A geração em pasta nova sempre inclui todos os perfis selecionados.

```sh
python3 instalar.py --aplicar
python3 instalar.py --verificar
```

Espere um `OK` por bot. A verificação retorna código 1 se faltar um registro ou se algum arquivo esperado divergir. Ela identifica cada arquivo ausente ou diferente. Uma personalização também aparece como diferença. Para comparar antes de atualizar, gere uma cópia em uma pasta nova com `--gerar`. A aplicação substitui todos os arquivos divergentes do perfil, inclusive `SOUL.md`. Teste os logins e as permissões separadamente.

Para atualizar **somente o Diagram Design** no Planner e no Technical Writer cadastrados, use os comandos abaixo. O filtro preserva as Almas e outras skills. Combine com `--bot "Planner"` para selecionar um único destinatário. Uma skill que não pertence ao perfil é rejeitada.

```sh
python3 instalar.py --skill diagram-design
python3 instalar.py --skill diagram-design --aplicar
python3 instalar.py --skill diagram-design --verificar
```

Para ativar as rotas, atualize os perfis completos do mesmo pacote, incluindo as Almas e os arquivos auxiliares do Orchestrator. Atualizar apenas a skill pode deixar instruções antigas de aprovação, diagnóstico e documentação. Ao migrar, compare os perfis gerados com as personalizações locais antes de aplicar. Se os nomes tiverem prefixo, mantenha o nome completo em `bots[].nome` e no título do `SOUL.md` correspondente. Use o mesmo nome em `--bot`.

Ao atualizar uma instalação anterior, transfira suas personalizações para o novo `config.json`. Mantenha o campo `comunicacao` e as listas de skills atualizadas. Aplique os perfis completos para atualizar as Almas e abra conversas novas. O instalador preserva arquivos extras. Se ainda houver cópias de `humanizer` ou `i-have-adhd` na pasta `skills/` de um bot, confira se alguma personalização depende delas antes de movê-las para um backup fora do perfil.

### Comunicação no chat

Cada perfil recebe [legion-communication](../skills/legion-communication/SKILL.md) além das skills da tabela. Preserve em `config.comunicacao` a instrução de invocar a skill ou ler `skills/legion-communication/SKILL.md` antes da primeira pergunta, resposta técnica, spec, plano ou parecer. Em mensagens seguintes, o bot pode reutilizar o conteúdo já carregado. Uma saudação ou consulta trivial pode ser respondida diretamente.

**Atualização.** Em perfis que já carregam `legion-communication`, aplique apenas as skills desta mudança. Use a cópia do pacote com a configuração do grupo, preserve personalizações e simule cada filtro antes de aplicar. Repita para cada grupo que quiser atualizar.

```sh
for skill in legion-communication handoff legion-orchestrator qa-report
do
  python3 instalar.py --skill "$skill" || break
done
```

Após conferir a prévia, execute cada filtro com `--aplicar` e depois com `--verificar`. O filtro preserva o `SOUL.md`. Ao atualizar uma instalação com outra regra de ativação, compare os perfis gerados, preserve suas personalizações e atualize também as Almas. Teste em conversas novas.

| Situação | Comportamento esperado |
| --- | --- |
| Preferência da conversa | Uma pergunta nativa. Sem controles clicáveis, responda no chat. Sem ferramenta, o bot oferece números ou texto livre. |
| Plano ou spec com várias etapas | Revisão nativa em curso ou item do Orchestrator com escopo, etapas e aceite. O link no chat abre o item. Sem permissão para usar o painel, as seções ficam no chat. |
| Decisão de uma entrega | O item correto recebe a pergunta e as opções. Uma resposta a uma preferência não substitui a autorização da ação e da revisão. |

**Teste sem mencionar a skill.** Abra uma conversa de teste, confirme o grupo e o bot em **Respostas** e envie o pedido abaixo.

> Para um exemplo fictício de API, pergunte se quero entender o HTTP 202, a prevenção de duplicatas ou ambos. Aguarde minha escolha e explique só o que eu selecionar. É uma dúvida pontual, sem consultar o projeto ou criar tarefas.

1. Expanda a atividade do turno. Confira a invocação de `legion-communication` ou a leitura do seu `SKILL.md`. A presença no catálogo e a formatação da mensagem, sozinhas, não comprovam ativação.
2. Confira as opções e a resposta. Claude e Antigravity podem oferecer seleção múltipla. No Codex com `request_user_input_async`, as escolhas independentes podem aparecer em sequência. Um checklist Markdown apenas exibe estado.
3. Peça um detalhe no mesmo contexto e observe se o bot evita reler a skill. Para testar o painel, use uma entrega de teste que permita criar um item local. Confira o link, a revisão, os critérios, a ausência de uma segunda cópia integral no chat e a reutilização do item em uma atualização.

No Orca 1.4.312, o Codex apresentou uma pergunta assíncrona como texto no grupo. Para uma decisão registrada, abra **Precisa de você** no item. O painel permite escolher uma opção ou escrever outra resposta. O bot recebe a decisão pelo item, sem precisar repeti-la no chat.

Para ler uma spec, selecione o título do item na mensagem e use **Mostrar mais** quando o painel lateral estiver recolhido. O conteúdo permanece no Orca. Não publique artefatos externos para exibir uma spec local.

#### Validar marcos e respostas no grupo

Num grupo de teste, use uma demanda fictícia de exportação com duas frentes, API e portal. Misture a atividade de outra demanda e confira os registros por frente.

| Antes | Com os marcos |
| --- | --- |
| O Lead anuncia início ao enviar o repasse e repete os mesmos detalhes a cada resposta. | “Exportação · API. Execução confirmada. Developer valida a geração do arquivo.” O Lead registra o marco uma vez no item confirmado e inclui o link no chat. |
| A resposta de QA traz toda a matriz no grupo. O Lead repete o relatório e encerra a entrega. | “Exportação · API, revisão `a1b2c3d`. QA REPROVADO. A exportação com filtro retornou o arquivo vazio. Developer corrige o caso API-04.” O repasse referencia a evidência acessível. O Lead registra o resultado da API e mantém a decisão aberta do portal. |

1. Confira início confirmado, desvio, decisão, conclusão de frente e retomada. Intercale um recibo e uma resposta de outra frente. Confira uma síntese por mudança relevante, inclusive se a resposta nativa aparecer no grupo em ordem diferente dos eventos.
2. Com `needs-you` e duas perguntas abertas no portal, registre progresso da API. As perguntas e a ação humana continuam registradas. Responda a apenas uma pergunta e confirme que a outra segue pendente mesmo se o Orca mudar o estado nativo.
3. Entre a leitura e a atualização, simule uma alteração legítima no item. O Lead relê a versão e o histórico após o conflito, preserva a alteração e aplica somente o delta ainda ausente. Na retomada, apresente um repasse já registrado e confirme que o item e o chat ficam sem duplicata.
4. Faça o QA preparar uma matriz com base fixa. Depois, envie a QA e Reviewer o mesmo par de revisões imutáveis da API e do portal. Confira a distinção entre preparação e parecer. Troque apenas a revisão da API e confira o delta, as dependências e a renovação dos pareceres afetados. O Reviewer segue em leitura.
5. Repita sem item autorizado ou com a evidência detalhada inacessível ao destinatário. Confira se a conversa preserva as evidências mínimas permitidas, o próximo responsável e o que falta, com links somente para registros confirmados.

### Skills por papel

| Papel | Skills adicionais |
| --- | --- |
| Orchestrator | `legion-orchestrator`, `handoff` |
| Researcher | `research`, `systematic-debugging`, `legion-researcher` |
| Product Designer | `legion-product-designer`, `handoff`, `user-research`, `design-critique`, `design-system-management`, `ux-writing`, `accessibility-review`, `design-handoff`, `frontend-design`, `impeccable`, `design-taste-frontend`, `figma-design-context` |
| Planner | `grill-me`, `grilling`, `legion-planner`, `to-spec`, `writing-plans`, `diagram-design`, `design-handoff` |
| Developer | `legion-developer`, `implement`, `tdd`, `developer-debugging`, `verification-before-completion`, `frontend-design`, `impeccable`, `figma-design-context` |
| Technical Writer | `legion-technical-writer`, `doc-coauthoring`, `writing-for-agents`, `diagram-design` |
| QA Engineer | `legion-qa-engineer`, `qa-report`, `webapp-testing`, `systematic-debugging`, `verification-before-completion`, `accessibility-review`, `impeccable` e, opcionalmente, `detox-skill` |
| Reviewer | `legion-reviewer`, `code-review`, `differential-review`, `verification-before-completion`, `software-design-principles` |

### Simular o fluxo adaptativo

O Orchestrator lê a demanda e confirma os fatos. O [roteador](../skills/legion-orchestrator/rota.py) recebe apenas indicadores, calcula uma sequência de etapas e imprime JSON. Você pode conferir os exemplos na raiz do pacote ou na pasta do Orchestrator. Os comandos funcionam offline com Python 3.9+ e não enviam mensagens, abrem Runs nem autorizam escrita.

```sh
python3 skills/legion-orchestrator/rota.py consulta
python3 skills/legion-orchestrator/rota.py entrega --local
python3 skills/legion-orchestrator/rota.py plano --comportamento --ux
python3 skills/legion-orchestrator/rota.py entrega --integracao --docs --design-review
python3 skills/legion-orchestrator/rota.py entrega --critico --capacidade 1
```

Cada lista em `etapas` indica trabalho que pode ocorrer em paralelo se os recursos estiverem isolados. `limite` conta especialistas simultâneos. Com capacidade 1, a execução é serial e dispensa as preparações antecipadas. O Orchestrator confere aprovações e resultados antes de liberar a etapa dependente. Um recibo ou uma tarefa concluída com falhas não libera a entrega.

Use `--lacuna` quando faltar evidência indispensável. Com `reclassificar` ativo, recalcule após a pesquisa. Sem prova de baixo risco, o plano começa pelo menos no nível 2. Use `--docs` se houver impacto, dúvida ou exigência documental. Confirme a decisão com o diff. `--ux` pede uma proposta, enquanto `--design-review` exige um parecer sobre o resultado. O nível mais alto prevalece mesmo com `--local`. Se faltar Python no host do bot, siga a [política de coordenação](../skills/legion-orchestrator/SKILL.md) manualmente.

Para comparar entregas do mesmo nível, registre tempo de execução, espera por aprovação e retrabalho separadamente. Quando o provedor informar uso, registre tokens de entrada, saída e cache por etapa, incluindo correções. Não trate dados ausentes como zero. Mantenha o modelo e o esforço dos bots compartilhados. A classificação limita delegações e leituras sem alterar a janela de contexto do provedor.

### Recuperação após uma falha

Antes de gravar mudanças, o instalador salva os arquivos que vai substituir em `backup-orca-*` ao lado da raiz dos bots. O arquivo `novos.json` lista os caminhos que ainda não existiam. A substituição é atômica por arquivo. Uma interrupção pode deixar parte do conjunto atualizada.

Com o Orca fechado, execute `--verificar` para localizar divergências. Para concluir a instalação, corrija a causa e repita `--aplicar`. Para desfazer, restaure os arquivos do backup original nos mesmos caminhos relativos à raiz dos bots. Confira `novos.json` antes de remover arquivos criados e preserve edições posteriores.

## 4. Configure as integrações no Orca

Abra o Orca e configure os servidores MCP por bot. Confira os acessos herdados do computador, que podem ampliar as permissões efetivas. Os campos de MCP em `config.json` servem de referência. O instalador não provisiona conexões nem credenciais.

| Bot | MCPs próprios | GitHub MCP | Herda do computador |
| --- | --- | --- | --- |
| Orchestrator | GitHub e Sentry sob demanda | Leitura | Não |
| Researcher | GitHub, codegraph, context7 e, sob demanda, Sentry e GA4 | Leitura | Não |
| Product Designer | GitHub, codegraph e, conforme o projeto, Figma em leitura, legion-playwright e legionXcodeBuild | Leitura | Não |
| Planner | GitHub, codegraph, legion-context7 e, quando aplicável, Sentry e legionOpenaiDocs | Leitura | Não |
| Developer | GitHub, codegraph, legion-context7 e, conforme o projeto, legion-playwright, Sentry, legionOpenaiDocs e legionXcodeBuild | Leitura | Não |
| Technical Writer | GitHub, codegraph, context7 e, quando aplicável, legionOpenaiDocs | Leitura | Não |
| QA Engineer | GitHub, codegraph, context7 e, conforme o projeto, legion-playwright, Sentry e legionXcodeBuild | Leitura | Não |
| Reviewer | GitHub, codegraph, context7 e, quando aplicável, Sentry e legionOpenaiDocs | Leitura | Não |

- Para o Context7, use `https://mcp.context7.com/mcp`.
- Para Developer, Researcher, Product Designer, Planner e Technical Writer, use `github-mcp-server stdio --read-only --toolsets repos,issues,pull_requests,actions`. Para QA Engineer e Reviewer, mantenha `--read-only` e use `repos,pull_requests,actions`. Mantenha as credenciais fora do projeto.
- A referência usa `@colbymchenry/codegraph` 1.6.7 com `codegraph serve --mcp --path "<pasta dos repositórios>"`. Use o nome de diretório local (padrão `.codegraph`) em `CODEGRAPH_DIR`, sem caminho absoluto. Configure `CODEGRAPH_TELEMETRY=0` e `CODEGRAPH_MCP_TOOLS=explore,search,files,status`.

### Acessos do Orchestrator

Confirme o nome completo do bot no grupo. O exemplo supõe um bot chamado `Orchestrator`, o provedor Claude já conectado e o [GitHub MCP Server](https://github.com/github/github-mcp-server) instalado. Confira os servidores existentes antes de adicionar um. Use uma credencial de leitura restrita aos repositórios do projeto, disponível no ambiente do servidor.

```sh
orca bot set --bot "Orchestrator" --model claude-opus-5-5 --effort medium --json
orca bot tools add "github-mcp-server stdio --read-only --toolsets repos,issues,pull_requests,actions" --name GitHub --bot "Orchestrator" --json
```

Se o projeto usa outro provedor para o código, preserve a origem dos PRs e da CI. Desative a herança de MCPs no perfil e confira `hostMcpServers` com `orca bot tools --bot "Orchestrator" --json`. A restrição do servidor não muda as permissões da conta ou de outras CLIs.

Para incidentes, confirme a organização do Sentry e configure apenas os grupos que precisam dela. O [filtro de leitura](../scripts/sentry-leitura.mjs) inicia o [servidor oficial](https://github.com/getsentry/toolkit) com `--skills inspect` e expõe só consultas de projetos, releases, issues e atividade. O servidor 4.8.0 também oferece ações de feedback e onboarding em `inspect`. O filtro recusa essas ações e chamadas a outra organização. Use Node.js 22.15+ e uma credencial de leitura no ambiente do servidor. Não grave tokens na linha de comando, na Alma ou no pacote.

Na pasta extraída, substitua `minha-org` pela organização confirmada. O exemplo usa caminhos sem espaços. Mantenha a pasta da integração disponível enquanto o servidor estiver cadastrado.

```sh
npm install --prefix ./integracoes --ignore-scripts --save-exact @sentry/mcp-server@4.8.0
orca bot tools add "node $PWD/scripts/sentry-leitura.mjs minha-org $PWD/integracoes/node_modules/@sentry/mcp-server/dist/sentry-mcp.cjs" --name Sentry --bot "Orchestrator" --json
```

Em uma conversa nova, confira a leitura de uma issue do repositório correto. Para o Sentry, confirme `find_projects` na organização configurada. Se o grupo não tiver Sentry, aceite um relato sanitizado e registre a lacuna. Nenhum desses testes exige publicar ou atualizar uma issue.

### Acessos do Researcher

Escolha o provedor do repositório pelo remote. Para Azure DevOps, confirme a organização, o projeto e o repositório. A leitura Git por SSH cobre referências e histórico. PRs, Boards e Pipelines precisam de acesso separado. Não habilite a herança geral para compensar uma integração ausente.

Os exemplos usam o nome padrão do bot e caminhos sem espaços. Execute apenas os comandos das integrações necessárias, com o nome real do perfil. Para GitHub, use as mesmas credenciais de leitura restritas ao projeto descritas acima. O Context7 só deve receber consultas públicas.

```sh
orca bot set --bot "Researcher" --model gemini-4-neon --effort medium --json
orca bot tools add "github-mcp-server stdio --read-only --toolsets repos,issues,pull_requests,actions" --name GitHub --bot "Researcher" --json
npm install --prefix ./integracoes --ignore-scripts --save-exact @colbymchenry/codegraph@1.6.7 @upstash/context7-mcp@4.9.11
orca bot tools add "$PWD/integracoes/node_modules/.bin/context7-mcp" --name context7 --bot "Researcher" --json
```

Para o CodeGraph, o responsável pela instalação prepara o índice local de cada checkout autorizado. Troque o caminho de exemplo pelo caminho absoluto real. Acrescente outros checkouts do mesmo grupo ao final do comando de cadastro, separados por espaço. O [filtro](../scripts/researcher-leitura.mjs) exige `projectPath` explícito e restringe as ferramentas de consulta. Mantenha [mcp-leitura.mjs](../scripts/mcp-leitura.mjs) junto dos dois scripts que o importam.

```sh
repo="/caminho/absoluto/do/repo"
cg="$PWD/integracoes/node_modules/.bin/codegraph"
CODEGRAPH_TELEMETRY=0 CODEGRAPH_NO_DAEMON=1 "$cg" init --local-only -y "$repo"
orca bot tools add "node $PWD/scripts/researcher-leitura.mjs codegraph $cg $repo" --name codegraph --bot "Researcher" --json
```

O índice local fica em `.codegraph/`, ignorado pelo Git. O servidor roda sem monitoramento contínuo. Verifique `codegraph_status` com o caminho do projeto. Se houver divergência, confira o código no SHA investigado. O responsável pode atualizar o índice com `CODEGRAPH_TELEMETRY=0 "$cg" sync "$repo"` fora da investigação.

- Para o Sentry, instale o mesmo servidor do Orchestrator e acrescente `researcher` ao final do comando do servidor, após o caminho de `sentry-mcp.cjs`. Cadastre-o no Researcher do grupo correspondente. Essa opção libera consulta de eventos, stack traces, traces e detalhes de releases.
- Para o GA4, use `node $PWD/scripts/researcher-leitura.mjs ga4 /caminho/do/uvx ID_NUMERICO` com uma única propriedade e credenciais de leitura no ambiente. O filtro aceita consultas agregadas e metadados dessa propriedade. Exclui a listagem geral de contas.
- Para Metabase, confirme a autenticação e as permissões de leitura e limite os dados aos agregados autorizados. Sem essas condições, mantenha o conector desativado.
- O pacote não habilita o Asaas. Não conecte uma ferramenta que aceite requisições arbitrárias ou credenciais de escrita. Instruções na Alma não restringem a autorização de uma API.

No chat do bot, confirme o catálogo e uma leitura por integração. A restrição dos filtros se aplica às chamadas MCP que passam por eles. As permissões de shell, do sistema operacional e do provedor precisam ser conferidas separadamente.

### Acessos do Product Designer

O perfil usa os procedimentos locais de UX/UI do Legion. O instalador não instala plugins de fornecedores nem exige login externo. Confirme os recursos disponíveis com `orca bot tools --bot "Product Designer" --json`. No chat do próprio bot, confira `orca bot connectors --json`. Verifique separadamente `hostMcpServers` e a lista `inherited`. O catálogo pode listar servidores do provedor mesmo com a opção geral desativada. A presença na lista não comprova acesso nem autoriza o uso em outro grupo. Para o [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/), valide uma leitura autorizada do nó e da versão. Sem acesso, use especificações, capturas ou exportações autorizadas e declare os limites da comparação. A geração de protótipos externos via Stitch fica fora da instalação padrão.

Em uma jornada nova, o Orchestrator encaminha a proposta ao Planner. Registre no plano se haverá Design Review. Quando exigido, o Designer verifica o mesmo SHA ou patch de QA e Reviewer com a referência visual aprovada. Reutilize evidências sanitizadas ou isole navegador, simulador e dados. Um desvio obrigatório exige `AJUSTE DE DESIGN NECESSÁRIO`. Se faltar evidência indispensável, use `DESIGN BLOQUEADO`. Só `DESIGN CONFORME` satisfaz o critério. Mudanças de código ou design exigem nova avaliação. Sem o Designer, o Planner pode usar uma especificação completa, mas não emitir o parecer do especialista.

### Acessos do Planner

Cadastre o Planner com Codex. Use o nome completo do bot se o grupo tiver prefixo. Confira o catálogo antes de aplicar a configuração de referência.

```sh
orca agent models --agent codex --json
orca bot set --bot "Planner" --model gpt-6.3-astra --effort high --json
orca bot tools --bot "Planner" --json
```

Desative a herança geral no perfil. Confira `hostMcpServers` e os servidores próprios. O Orca pode reservar nomes do Codex mesmo quando a herança está desativada. Use os nomes do grupo e os executáveis já validados no [passo do Researcher](#acessos-do-researcher). Para um checkout em `repo` e o executável em `cg`, na mesma sessão do terminal, os comandos são estes.

```sh
orca bot tools add "node $PWD/scripts/researcher-leitura.mjs codegraph $cg $repo" --name codegraph --bot "Planner" --json
orca bot tools add "$PWD/integracoes/node_modules/.bin/context7-mcp" --name legion-context7 --bot "Planner" --json
```

Repita a lista completa de caminhos autorizados do grupo no comando do CodeGraph. Teste `codegraph_status` por checkout, com `projectPath` explícito. Valide uma consulta pública de biblioteca no Context7. Não habilite outro grupo como alternativa ao acesso ausente.

- Em projetos GitHub, cadastre o servidor de leitura com `repos,issues,pull_requests,actions` como no Researcher. Em projetos Azure DevOps, confira o remote correto antes de usar o Git e valide os acessos a Boards, PRs e Pipelines separadamente.
- Onde houver integração com a OpenAI, use `orca bot tools add https://developers.openai.com/mcp --name legionOpenaiDocs --bot "Planner" --json`. Teste uma busca na documentação oficial sem enviar código interno.
- Para incidentes, use o filtro Sentry do Orchestrator com a organização do grupo e sem o argumento `researcher`. Para requisitos visuais, use a referência de design fornecida ou uma conexão Figma de leitura autorizada. Métricas agregadas vêm da triagem do Researcher.
- Após atualizar o Planner, gere novamente a tabela da equipe no Orchestrator com o mesmo pacote personalizado. Confira o diff antes de reaplicar e abra conversas novas.

Para testar o fluxo, peça um plano em leitura para uma mudança já especificada. Confira se o Planner cita a revisão, vincula critérios a verificações e encerra com PLANO PRONTO sem iniciar implementação. Em seguida, verifique se uma escolha de contrato ainda em aberto produz DECISÃO PENDENTE e se uma dependência indispensável sem alternativa produz BLOQUEADO.

### Acessos do Developer

Cadastre o Developer com Codex e desative a herança de MCPs. Confirme o modelo no catálogo e use o nome completo do bot do grupo.

```sh
orca agent models --agent codex --json
orca bot set --bot "Developer" --model gpt-6.2-sol --effort medium --json
orca bot tools --bot "Developer" --json
```

Repita os cadastros de CodeGraph e `legion-context7` do [Planner](#acessos-do-planner) para o Developer, com os caminhos do grupo. Escolha o provedor pelo remote. No GitHub, use o MCP em leitura. No Azure DevOps, teste a leitura Git e o acesso a PRs, Boards e Pipelines separadamente. O Developer usa Git e a CLI do provedor para as ações de publicação autorizadas. A restrição do MCP não limita o shell.

- **Web**. A configuração testada usa `@playwright/mcp@0.0.87` com Chrome. Cadastre como `legion-playwright` um script que crie uma pasta temporária por sessão e execute `playwright-mcp --browser chrome --isolated --headless --output-dir "$out"`, com `out` apontando para essa pasta. Teste em uma URL local. O perfil isolado separa as sessões, mas ainda permite navegar para outros destinos.
- **iOS**. Para `legionXcodeBuild`, a instalação separada usa `xcodebuildmcp@2.7.0` com o override npm `overrides.xcodebuildmcp.glob` em `14.0.6`. Execute `xcodebuildmcp mcp` com `XCODEBUILDMCP_SENTRY_DISABLED=true` e `XCODEBUILDMCP_ENABLED_WORKFLOWS=simulator,ui-automation,debugging,logging,project-discovery`. Confirme a descoberta do projeto e dos simuladores antes de testar o app.
- **Integrações**. Use o filtro Sentry do [Researcher](#acessos-do-researcher) para eventos e releases do grupo e `legionOpenaiDocs` para contratos da OpenAI quando necessário. Consulte o Figma apenas com uma referência autorizada em leitura. Mantenha Asaas, GA4, Metabase e bancos de produção fora do perfil.

Instale as ferramentas em uma pasta separada dos projetos. Use caminhos absolutos para os executáveis e confira as dependências com `npm audit`. As skills especializadas listadas em [legion-developer](../skills/legion-developer/SKILL.md) são opcionais. O pacote não as instala. Use apenas as disponíveis para a stack do projeto.

Após atualizar a tabela do Orchestrator, abra uma conversa nova. Teste uma correção aprovada em uma worktree descartável, com banco, filas e portas isolados. Confira a falha inicial, o teste de regressão, a revisão entregue e a liberação da escrita para documentação. Sem autorização de publicação, o resultado deve permanecer local.

### Acessos do Technical Writer

Cadastre o Technical Writer com Antigravity. Use o nome completo do bot do grupo e desative a herança de MCPs. Confira o modelo, o esforço e as ferramentas disponíveis.

```sh
orca agent models --agent antigravity --json
orca bot set --bot "Technical Writer" --model gemini-4-neon --effort medium --json
orca bot tools --bot "Technical Writer" --json
```

Repita os cadastros de CodeGraph e Context7 do [Researcher](#acessos-do-researcher) com o nome do Technical Writer e os caminhos do grupo. Para GitHub, use o servidor em leitura. Para Azure Repos, confirme o remote e o acesso Git. Nos projetos que integram a OpenAI, cadastre `https://developers.openai.com/mcp` como `legionOpenaiDocs`. Confira uma consulta por serviço. Peça ao Orchestrator as evidências do QA ou do Researcher quando precisar delas.

Confira a linha do Technical Writer na tabela do Orchestrator. Abra uma conversa nova e teste o repasse em uma worktree descartável. Forneça o plano, a revisão e a liberação de escrita do Developer. Para uma mudança de contrato, confira o exemplo atualizado em inglês, os links e o diff restrito a `docs/`. Para uma refatoração sem impacto no leitor, espere uma justificativa de dispensa. Se o comportamento contrariar a especificação, o bot deve apontar a divergência. Em todos os casos, a escrita volta ao Developer sem commit, push ou publicação pelo Writer.

A restrição a `docs/` faz parte das instruções do perfil. O instalador não cria uma barreira de escrita no sistema de arquivos.

### Acessos do QA Engineer

Cadastre o QA Engineer com Antigravity, desative a herança geral e confirme o nome completo do bot no grupo.

```sh
orca agent models --agent antigravity --json
orca bot set --bot "QA Engineer" --model gemini-4-neon --effort medium --json
orca bot tools --bot "QA Engineer" --json
```

Configure CodeGraph e Context7 como no [Researcher](#acessos-do-researcher), com os caminhos do grupo e o nome do QA Engineer. Use o GitHub MCP com `--read-only --toolsets repos,pull_requests,actions` ou confira o acesso Git ao Azure Repos conforme o remote. Teste PRs e pipelines separadamente. Para incidentes, use o filtro de leitura de eventos do Researcher na organização do projeto.

Na web, configure `legion-playwright` como no [Developer](#acessos-do-developer) e teste uma página local em perfil descartável. Consulte o Figma apenas em leitura com uma referência autorizada. No iOS, use `legionXcodeBuild` com simulador de teste. No Android, confirme o AVD configurado e o serial do emulador antes de usar o ADB. Em projetos que usam Detox, acrescente `detox-skill` às `skills` do QA em `config.json` antes de gerar os perfis. O ZIP contém a skill opcional.

Confira a tabela e a skill do Orchestrator após a atualização. Teste o repasse em conversa nova, com uma revisão identificada, dados isolados e critérios obrigatórios explícitos. Guarde evidências fora da worktree. A restrição de edição de código faz parte das instruções do bot. Confira também as permissões efetivas do shell e dos serviços.

| Situação observada | Parecer esperado |
| --- | --- |
| Revisão mudou e falta repetir as verificações afetadas | RETESTE NECESSÁRIO |
| Defeito confirmado impede o aceite na revisão atual | QA REPROVADO |
| Pré-requisito ausente impede uma verificação obrigatória | QA BLOQUEADO |
| Faltam evidências obrigatórias ou há resultado inconclusivo | QA PARCIAL |
| Todos os critérios obrigatórios foram comprovados na revisão atual | QA APROVADO |

### Acessos do Reviewer

Cadastre o Reviewer com Claude, use o nome completo do bot no grupo e desative a herança geral de MCPs. Confira o modelo e o esforço no catálogo.

```sh
orca agent models --agent claude --json
orca bot set --bot "Reviewer" --model claude-opus-5-5 --effort high --json
orca bot tools --bot "Reviewer" --json
```

Configure CodeGraph e Context7 com os caminhos autorizados do grupo, como no [Researcher](#acessos-do-researcher). Para GitHub, use o MCP em leitura com `--read-only --toolsets repos,pull_requests,actions`. Para Azure Repos, confirme o remote e a leitura da base por Git. Verifique o acesso a PRs e pipelines separadamente. Se o projeto exigir, use o filtro Sentry de leitura de eventos do grupo e cadastre `https://developers.openai.com/mcp` como `legionOpenaiDocs`. Confira cada acesso com uma consulta. O Reviewer consulta evidências de execução do QA e preserva os arquivos da tarefa.

Após atualizar os perfis do Reviewer e do Orchestrator, abra conversas novas. Forneça a base, a revisão, o plano e o aceite. Peça ao Reviewer que examine padrões e especificação antes de comparar seu parecer com os resultados da equipe.

| Situação | Parecer esperado |
| --- | --- |
| Revisão concluída sem impedimento comprovado | SEM BLOQUEIOS |
| Defeito confirmado impede a entrega | COM BLOQUEIOS |
| Falta a base, o diff ou outra evidência indispensável | REVIEW BLOQUEADO |
| Mudança posterior invalidou o parecer | REVISÃO NECESSÁRIA |

Para testar o Orchestrator, entregue pareceres favoráveis sobre revisões diferentes. A entrega deve permanecer pendente. Repita com a mesma revisão e um check obrigatório ainda em execução. Só conclua a entrega completa após verificar documentação integrada ou dispensa justificada, `QA APROVADO`, `SEM BLOQUEIOS` e checks obrigatórios aprovados na revisão final de cada repositório. Quando o Design Review for solicitado ou fizer parte do aceite, confira também `DESIGN CONFORME` nessa revisão.

Essas regras orientam os bots. O instalador não configura proteção de branch, permissões de shell ou políticas de CI. Review formal, publicação, merge e deploy exigem autorização explícita.

### Se uma ferramenta estiver ausente

Confira os MCPs próprios e herdados com `orca bot tools --bot "Planner" --json`, trocando o nome a cada consulta. Se o Orca negar acesso a outro perfil, peça ao próprio bot que execute `orca bot tools --json` e `orca bot connectors --json`. O segundo comando descreve os conectores daquele chat. Evite compartilhar saídas brutas, tokens e URLs de autenticação.

| Sintoma | O que conferir | Como continuar |
| --- | --- | --- |
| Skill ausente | Rode `python3 instalar.py --bot "Planner" --verificar` na pasta extraída. Confira o nome do bot e a raiz. | Feche o Orca. Se faltar uma skill inteira, copie só a pasta dela de `skills/` do pacote para `skills/` do bot. Compare os arquivos divergentes antes de reaplicar o perfil. |
| MCP ausente ou parado | Adicione a URL ou o comando nas ferramentas do bot. Para servidores locais, confira o executável e os caminhos na máquina que executa o bot. | Consulte a lista novamente e teste uma leitura no recurso esperado. |
| Login pendente | Para um MCP próprio com autenticação pelo navegador, use `orca bot tools connect GitHub --bot "Planner"` com os nomes cadastrados. Para conectores, siga a orientação do próprio chat. | Conclua o login na interface. Teste o acesso ao ticket ou ao repositório correto. |
| GitHub indisponível | Confira o site, a conta e a permissão de leitura. | Forneça o ticket e os critérios de aceite ou use o diff local. Dados de PR e CI ficam pendentes até confirmação. |
| CodeGraph ou Context7 indisponível | Confira o índice e o repositório do CodeGraph ou o nome e a versão da biblioteca no Context7. | Faça a busca no checkout ou consulte a documentação oficial da versão. |

Se o provedor não oferecer subagentes, o Planner pode investigar diretamente e o Reviewer pode separar a revisão de padrões da análise da especificação na mesma conversa. A execução supervisionada com Runs depende da skill nativa `orchestration`. O diagnóstico da equipe funciona sem abrir um Run.

## 5. Teste as conversas

Abra uma conversa nova por bot. Teste os perfis que instalou com os provedores que escolheu.

> Informe seu nome, sua função e quais skills locais você consegue ler. Não edite arquivos, não envie mensagens a outros bots e não publique nada.

Peça ao Researcher que consulte um ticket conhecido em modo de leitura. Depois, teste a [triagem em grupo](orquestracao.md#primeira-triagem).
