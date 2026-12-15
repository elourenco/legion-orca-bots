# Instalação e acessos

[Voltar ao README](../README.md)

A configuração de referência usa Orca 1.4.310 no macOS. Para executar o [instalador](../instalar.py), basta Python 3.9 ou superior, sem dependências extras. Use um provedor que consiga responder no seu Orca. Os exemplos usam a CLI `orca` do macOS. Se o executável tiver outro nome, use o indicado pela instalação. Com RTK, use `rtk proxy` antes do comando. Sem ele, execute o comando diretamente se o projeto permitir.

## 1. Personalize os perfis

Na raiz do projeto, edite o bloco `config` em [config.json](../config.json). Todos os valores devem ser textos preenchidos, sem quebras de linha.

| Campo | Valor esperado |
| --- | --- |
| `pessoa`, `grupo` | Nome de quem aprova o trabalho e nome do grupo no Orca. |
| `projeto`, `workspace` | Nome do projeto e pasta local dos repositórios. O instalador expande `~`. |
| `organizacao`, `prefixo` | Organização no GitHub e prefixo das novas branches, como `feature/`. |
| `ui`, `automacao` | Nomes dos repositórios da interface e dos testes de ponta a ponta. |

Se o projeto não tiver uma suíte separada, informe o repositório que contém os testes em `automacao`. O [QA Engineer](../bots/qa-engineer/SOUL.md) segue o runner do projeto. Cypress é um exemplo. Se usar `--workspace` para substituir a pasta na linha de comando, repita a opção na simulação, aplicação e verificação.

Para experimentar um único perfil, use uma pasta nova. Este comando dispensa o cadastro no Orca.

```sh
python3 instalar.py --bot "QA Engineer" --gerar meus-perfis
```

O [formulário offline](../Referencia.html) contém uma cópia dos dados e prompts. Ele não lê nem grava o arquivo `config.json`. Para manter a página alinhada ao pacote, atualize também o objeto `data` no HTML quando mudar os perfis.

## 2. Escolha o provedor e cadastre os bots

Comece pelo [Orchestrator](../README.md#comece-com-o-orchestrator). Se ele ainda não responder, confira o login do provedor no Orca. Selecione um modelo disponível e abra uma conversa nova. Sem a CLI, faça essa conferência na interface.

No computador que executa os bots, consulte o catálogo. Substitua `codex` por um ID retornado pelo primeiro comando.

```sh
orca agent installed --json
orca agent models --agent codex --json
```

A primeira consulta lista as CLIs instaladas. A segunda pode abrir uma sessão temporária para descobrir modelos. Confira `id`, `efforts` e `defaultEffort` quando disponíveis. Use o padrão se o modelo não aceitar o esforço sugerido. Uma resposta no chat confirma que o provedor funciona para aquele bot. Acesso aos repositórios e conectores exige testes separados.

### Configuração de referência

Crie os bots na interface com os nomes exatos da tabela. Outra opção é abrir **Como cadastrar no Orca** na página offline e pedir a um bot existente que execute a proposta `bot create --offer`. Confira e aceite cada cartão. Para trabalhar em grupo, reúna os sete bots no grupo definido em `grupo`.

| Nome | Agente | Modelo de referência | Esforço |
| --- | --- | --- | --- |
| Orchestrator | Copilot | `claude-haiku-5.5` | Padrão |
| Researcher | Copilot | `claude-haiku-5.5` | medium |
| Planner | Copilot | `gpt-6.3-astra` | high |
| Developer | Copilot | `claude-opus-5.5` | medium |
| Technical Writer | Copilot | Padrão do agente | Padrão |
| QA Engineer | Grok | Padrão do agente | Padrão |
| Reviewer | Copilot | `claude-opus-5.5` | high |

Se o modelo não estiver disponível, escolha outro no Orca. O instalador preserva o agente local. Ele procura o campo `name` em cada `bot.json` e exige um ID. Nomes duplicados entre os registros selecionados interrompem a operação.

O Orchestrator recebe a tabela completa de provedores, modelos, esforços, skills e MCPs a partir de `config.json`, mesmo na instalação individual. Reaplique o Orchestrator se mudar essas referências. O diagnóstico compara recomendações com evidências disponíveis e identifica o que precisa de confirmação no chat de cada bot.

## 3. Simule, aplique e confira

Liste os bots com o Orca aberto. Execute o instalador sem argumentos para ver os arquivos que mudariam e os cadastros ausentes.

```sh
orca bot list --json
python3 instalar.py
```

A raiz padrão é `~/.orca/bots`. Para usar outro diretório, passe `--raiz "/caminho/dos/bots"` em todas as chamadas de instalação. Para limitar a operação, acrescente `--bot "QA Engineer"` em cada etapa.

Feche o Orca antes de aplicar. Se faltar algum dos registros selecionados, a aplicação para antes de gravar.

```sh
python3 instalar.py --aplicar
python3 instalar.py --verificar
```

Espere um `OK` por bot. A verificação retorna código 1 se faltar um registro ou se algum arquivo esperado divergir. Ela identifica cada arquivo ausente ou diferente. Uma personalização também aparece como diferença. Para comparar antes de atualizar, gere uma cópia em uma pasta nova com `--gerar`. A aplicação substitui todos os arquivos divergentes do perfil, inclusive `SOUL.md`. Teste os logins e as permissões separadamente.

Cada bot recebe `SOUL.md` e a skill `humanizer`. O Orchestrator recebe também `i-have-adhd`, o Planner recebe `grill-me` e `grilling`, e o Reviewer recebe `code-review`. Skills do próprio Orca, como `orchestration`, dependem da versão instalada.

### Recuperação após uma falha

Antes de gravar mudanças, o instalador salva os arquivos que vai substituir em `backup-orca-*` ao lado da raiz dos bots. O arquivo `novos.json` lista os caminhos que ainda não existiam. A substituição é atômica por arquivo. Uma interrupção pode deixar parte do conjunto atualizada.

Com o Orca fechado, execute `--verificar` para localizar divergências. Para concluir a instalação, corrija a causa e repita `--aplicar`. Para desfazer, restaure os arquivos do backup original nos mesmos caminhos relativos à raiz dos bots. Confira `novos.json` antes de remover arquivos criados e preserve edições posteriores.

## 4. Configure as integrações no Orca

Abra o Orca e configure os servidores MCP por bot. Confira os acessos herdados do computador, que podem ampliar as permissões efetivas. Os campos de MCP em `config.json` servem de referência. O instalador não provisiona conexões nem credenciais.

| Bot | MCPs próprios | GitHub MCP | Herda do computador |
| --- | --- | --- | --- |
| Orchestrator | Nenhum | Nenhum | Não |
| Researcher | Jira, GitHub, codegraph | Leitura | Não |
| Planner | Jira, GitHub, codegraph, context7 | Leitura | Sim |
| Developer | GitHub, context7 | Escrita sob autorização | Não |
| Technical Writer | Nenhum | Nenhum | Não |
| QA Engineer | GitHub, codegraph, context7 | Leitura | Sim |
| Reviewer | GitHub | Leitura | Não |

- Conecte o Jira em `https://mcp.atlassian.com/v2/mcp` e o Context7 em `https://mcp.context7.com/mcp`. Para conferir a conexão alternativa do Jira, use `orca jira connection --json`.
- Para o Developer, use `github-mcp-server stdio --toolsets repos,pull_requests,actions`. Acrescente `--read-only` para Planner, QA Engineer e Reviewer. Para o Researcher, use `github-mcp-server stdio --toolsets repos,pull_requests --read-only`. Mantenha as credenciais fora do projeto.
- A referência usa `@colbymchenry/codegraph` 1.6.7 com `codegraph serve --mcp --path "<pasta dos repositórios>"`. Aponte `CODEGRAPH_DIR` para o índice local e configure `CODEGRAPH_TELEMETRY=0` e `CODEGRAPH_MCP_TOOLS=explore,search,files,status`.

### Se uma ferramenta estiver ausente

Confira os MCPs próprios e herdados com `orca bot tools --bot "Planner" --json`, trocando o nome a cada consulta. Se o Orca negar acesso a outro perfil, peça ao próprio bot que execute `orca bot tools --json` e `orca bot connectors --json`. O segundo comando descreve os conectores daquele chat. Evite compartilhar saídas brutas, tokens e URLs de autenticação.

| Sintoma | O que conferir | Como continuar |
| --- | --- | --- |
| Skill ausente | Rode `python3 instalar.py --bot "Planner" --verificar` na pasta extraída. Confira o nome do bot e a raiz. | Feche o Orca. Se faltar uma skill inteira, copie só a pasta dela de `skills/` do pacote para `skills/` do bot. Compare os arquivos divergentes antes de reaplicar o perfil. |
| MCP ausente ou parado | Adicione a URL ou o comando nas ferramentas do bot. Para servidores locais, confira o executável e os caminhos na máquina que executa o bot. | Consulte a lista novamente e teste uma leitura no recurso esperado. |
| Login pendente | Para um MCP próprio com autenticação pelo navegador, use `orca bot tools connect Jira --bot "Planner"` com os nomes cadastrados. Para conectores, siga a orientação do próprio chat. | Conclua o login na interface. Teste o acesso ao ticket ou ao repositório correto. |
| Jira ou GitHub indisponível | Confira o site, a conta e a permissão de leitura. | Forneça o ticket e os critérios de aceite ou use o diff local. Dados de PR e CI ficam pendentes até confirmação. |
| CodeGraph ou Context7 indisponível | Confira o índice e o repositório do CodeGraph ou o nome e a versão da biblioteca no Context7. | Faça a busca no checkout ou consulte a documentação oficial da versão. |

Se o provedor não oferecer subagentes, o Planner pode investigar diretamente e o Reviewer pode separar a revisão de padrões da análise da especificação na mesma conversa. A execução supervisionada com Runs depende da skill nativa `orchestration`. O diagnóstico da equipe funciona sem abrir um Run.

## 5. Teste as conversas

Abra uma conversa nova por bot. Teste os perfis que instalou com os provedores que escolheu.

> Informe seu nome, sua função e quais skills locais você consegue ler. Não edite arquivos, não envie mensagens a outros bots e não publique nada.

Peça ao Researcher que consulte um ticket conhecido em modo de leitura. Depois, teste a [triagem em grupo](../README.md#primeira-triagem).
