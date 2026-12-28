# Diagnóstico, consumo, segurança e vários projetos

Este guia cobre o que a equipe confere sozinha, o que ela mede, o que ela de fato impede e como trabalha em mais de um repositório. Tudo aqui é opcional: uma equipe que não muda nenhuma destas opções continua igual.

## Diagnóstico da equipe

Abra **Equipe → Diagnóstico** e escolha **Rodar diagnóstico**. O Legion confere rotas, permissões, modelos, integrações, Git, Orca, armazenamento, consumo e segurança de uma vez. Cada achado traz:

- a severidade: **Erro** impede uma entrega, **Atenção** tende a causar retrabalho, **Informativo** só descreve;
- a evidência, com os nomes dos perfis, projetos ou arquivos envolvidos;
- o impacto, em uma frase;
- a correção, quando existe. **Ver o que muda** mostra o antes e o depois. Nada é alterado até você aplicar.

Uma correção passa pela mesma validação de qualquer edição da equipe e grava uma revisão nova. **Desfazer** restaura a revisão anterior. Antes de um reparo no banco local, o Legion salva um backup em `~/.orca/legion/backups/`.

Achados informativos podem ser marcados como **aceitos pela equipe**. Eles continuam na lista, sem pedir ação.

Quando o Orca não responde, a área aparece em **Não conferido**. Isso não é aprovação: rode de novo depois.

O orquestrador também roda o diagnóstico pelo chat, com `diagnóstico`.

## O que o Legion segue do Orca

Em **Configuração → Projetos**:

| Opção | O que faz |
| --- | --- |
| **Nome das branches novas** | **Prefixo da equipe** usa o prefixo do Legion. Com **Prefixo configurado no Orca**, o Legion pede só o nome e o Orca aplica o prefixo dele ao criar a worktree. |
| **Setup do projeto na worktree nova** | **Pular** não roda nada. **Seguir a política do repositório no Orca** roda o setup quando o repositório está configurado para isso. **Sempre rodar** roda em toda worktree nova. |

A base sugerida para cada projeto segue esta ordem: a base pedida na demanda, a base definida para o repositório no Orca, a branch padrão do remoto e, por fim, `main` ou `master`. O Legion não escolhe outra branch: sem nenhuma dessas, ele pede a base. Uma base pedida que não existe também para a criação, em vez de cair em outra.

A tela de branches mostra, antes de criar, a base e de onde ela veio, se o setup vai rodar e onde a equipe decidiu diferente do Orca. Quando o setup deixa arquivos na worktree, a entrega para e mostra a lista.

A CLI do Orca não mostra o prefixo de branch antes da criação. Por isso, seguindo o Orca, a prévia mostra só o nome pedido, e a branch final aparece depois de criada. O diagnóstico avisa quando o prefixo da equipe difere do usuário Git que o Orca usa para nomear as branches.

## Consumo e limites

### De onde vêm os números

O Orca não informa tokens por sessão. O Legion lê os registros que o próprio agente grava:

- **Claude Code**: `~/.claude/projects/`, uma pasta por diretório de trabalho.
- **Codex**: `~/.codex/sessions/`, um arquivo por sessão.

Cada sessão é ligada à tentativa pela worktree e pelo intervalo de tempo. O painel diz a origem de cada número: **registro do agente**, **relato do agente** ou **estimativa pelo briefing**. Para os outros agentes só existe a estimativa.

Entrada, saída e gravação de cache contam para os limites. Leitura de cache aparece separada e não conta.

### Limites

Em **Configuração → Modelos e consumo**:

| Limite | Efeito |
| --- | --- |
| **Por entrega** | Recusa novas sessões quando a entrega passa do valor. |
| **Por etapa** | Soma as tentativas da etapa. A sessão que ultrapassa é parada, e a etapa não repete sem um limite maior. |
| **Por perfil em cada entrega** | Recusa novas sessões daquele perfil na entrega. |
| **Da equipe por período** | Vale para as últimas 24 horas, 7 dias ou 30 dias. |

O aviso de proximidade aparece no percentual que você escolher, uma vez por limite. Zero desativa cada limite.

**Texto fixo do briefing → Enxuto** entrega as skills e os arquivos autorizados como resumo e caminho. O agente lê o que precisar. O diagnóstico mostra quanto cada perfil recebe nos dois modos.

### O que não é medido

- Um agente que não grava registro local só tem estimativa.
- Se você abrir uma sessão sua do Claude Code ou do Codex na mesma worktree durante uma tentativa, ela pode entrar na conta da tentativa.
- A parada no limite da etapa acontece na leitura seguinte do registro. A sessão pode passar um pouco do valor.

## Segurança

### Aplicado, conferido depois ou só instrução

O diagnóstico lista, com os perfis da equipe, em qual destes grupos cada regra está:

| Grupo | Exemplos |
| --- | --- |
| **Aplicado** | Escrita só depois do plano aprovado. Commit, push e PR só com a sua aprovação na revisão exata. Prazo da etapa, limites de consumo, número de tentativas e vagas de paralelismo. Texto com credencial recusado. |
| **Conferido depois** | Arquivos fora dos caminhos autorizados: o Git mede ao fim de cada etapa e reprova a etapa, mas o agente não é impedido de escrever. |
| **Só instrução** | Rede, lista de comandos e os MCPs que o agente herda da configuração local. O Orca não oferece isolamento de processo nem de rede para a sessão. |

### Trilha de auditoria

Aprovações, sessões iniciadas, recusas por limite, passos de publicação, reparos e mudanças na equipe ficam numa tabela só de acréscimo. Cada registro guarda o hash do anterior. **Equipe → Diagnóstico → Ver a trilha** mostra os últimos registros e confere a cadeia. Um registro alterado aparece como erro no diagnóstico.

### Opções

Em **Configuração → Permissões**:

- **Passos da publicação → Um pedido da pessoa para cada passo**: commit, push e PR deixam de sair juntos.
- **Ambiente dos testes do projeto → Sem variáveis com nome de segredo**: os comandos de teste rodam sem `*_TOKEN`, `*_SECRET`, `*_KEY` e parecidas. Liste em **Variáveis mantidas nos testes** as que o projeto precisa. O diagnóstico mostra só os nomes, nunca os valores.

### Texto de fora

Uma demanda ou um comentário de PR que tenta dar ordens ao agente fica marcado como **Texto suspeito na demanda**. O aviso aparece para você e vai no briefing, junto do dado. A detecção é por frases conhecidas: ela reduz o risco, não o elimina.

## Vários projetos

### Dependências

Em **Configuração → Execução e concorrência → Dependências entre projetos**, diga de quais projetos cada um depende. O Legion recusa ciclos.

Numa entrega:

- a primeira escrita de um projeto espera a dos projetos de que ele depende, e os independentes andam juntos;
- devolver o trabalho de um projeto devolve também o de quem depende dele;
- quem escreve depois recebe o caminho do checkout do projeto anterior, para ler o contrato que mudou;
- o rascunho de cada PR diz de quem ele depende e a ordem de merge, e o push e o PR saem nessa ordem.

Uma ordem pedida para uma entrega continua valendo mais que as dependências da equipe.

### Portas

Antes de uma etapa de escrita ou de QA, o Legion consulta as portas em uso no Orca. O agente recebe as que estão com outros workspaces e a orientação de usar outra. É um aviso: nada impede o agente de tentar. O diagnóstico mostra as portas presas por entregas em andamento.

## Modelos

Cada tentativa que não passa guarda a causa: modelo ou agente indisponível, cota do provedor, falha na preparação, limite de consumo, prazo, escrita fora do combinado, falta de especificação, sessão encerrada com falha ou relato do próprio agente. A causa de cota é lida do texto da falha e pode errar.

Em **Configuração → Modelos e consumo**:

| Opção | O que faz |
| --- | --- |
| **Quando o modelo ficar indisponível ou sem cota → Seguir com a próxima alternativa autorizada** | A etapa volta à fila com a próxima alternativa do perfil, uma vez cada. Exige **Quando o provedor falhar → Revisar alternativas autorizadas**. |
| **Reduzir as sessões simultâneas quando o provedor limitar o uso** | Com duas falhas por cota em dez minutos, a equipe passa a subir metade das sessões. Ligado por padrão. |
| **Usar um modelo mais leve nas rotas até o nível** | Nas rotas até o nível escolhido, cada perfil parte da alternativa que você indicar. Se ela sair do perfil, a etapa usa o modelo principal. |

Quando a mesma falha se repete com o mesmo agente e modelo, a entrega mostra **Falha repetida**. Repetir continua sendo decisão sua.

## Indicadores

**Configuração → Indicadores da equipe** soma as entregas criadas em 7, 30 ou 90 dias: consumo, tempo até concluir, taxa de conclusão, falhas por causa, repetições, voltas de correção, espera por aprovação e sessões simultâneas. As tabelas comparam modelos, rotas e perfis e mostram as etapas onde o tempo vai.

A lista de MCPs mostra o que foi entregue a cada sessão. O Legion não vê as chamadas feitas dentro do agente.
