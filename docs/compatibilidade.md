# Compatibilidade do Legion com o Orca

A referência das etapas 00 e 01 é o Legion 0.1.17, revisão `bb2f5d07e4bff437be3d2b36326b508d3fab5887`. O manifesto declara Orca 1.4.313 como versão mínima. Os testes locais reproduzem os contratos da referência. A validação de uma versão instalada precisa confirmar as superfícies e os provedores usados naquele host.

| Superfície | Evidência de capacidade | Degradação |
| --- | --- | --- |
| Painel e editor `.legion` | O adaptador consulta `workspace.readContext` e resolve um único projeto local por `workspace.list` e `project.list`. | Sem foco ou vínculo local inequívoco, a contagem global e a seleção manual continuam disponíveis. Falha de protocolo mantém o diagnóstico de indisponibilidade. |
| Inventário local | O adaptador verifica os resultados da CLI de `repo list`, `project list` e `bot list`. A identidade do bot também depende do cadastro local consistente. | Inventário indisponível mantém o erro de leitura. Um resultado válido sem o repositório permite diagnosticar pasta fora do inventário. |
| Grupos de projetos | No laboratório 1.4.314, a CLI expôs `projectGroupId` quando havia associação. O adaptador preserva o campo quando fornecido. | A seleção legada segue `workspace + repos`. A etapa 00 preserva o grupo como metadado opcional e não infere sua identidade por diretório. |
| Sessão individual e sala coletiva | O item nativo fornece dono, UID, último evento e chat. A abertura do chat individual relê o item. IDs `bot-group-member-` identificam sessões de membros. | Sem vínculo verificável a ação fica indisponível. Para sala coletiva, o usuário pode navegar pela lista de bots. |
| MCP Apps | O servidor do Legion anuncia o recurso da interface MCP e produz também o resumo textual. A renderização e as ações do cartão dependem do cliente. O laboratório 1.4.314 demonstrou o cartão com Codex. | A conversa recebe o resumo e o usuário pode consultar o Fluxo. A indisponibilidade do cartão não altera o estado da entrega. |
| Painel lateral | O painel e o editor ampliado são declarados no manifesto. A navegação existente usa a instalação em execução quando a CLI identifica uma única chave aplicável. | Quando o host recusa a abertura, o painel pode ser aberto pelo menu do Orca. |
| Histórico de itens | `bot item list` com cursor e `bot item show` fornecem o legado. A atividade valida dono, identidade e consistência entre os extremos do histórico retornado e o último evento do item. | Histórico malformado ou divergente permanece indisponível. A execução e os eventos persistidos pelo Legion continuam consultáveis. |
| Consulta de conversa e pergunta nativa | No laboratório 1.4.314 com Codex, `agent read` identificou a sessão e entregou entradas com `kind`, `role` e `text`. A pergunta nativa foi exibida e sua escolha chegou ao histórico como texto. Em uma conversa real na 1.4.329 com Claude, `AskUserQuestion` apareceu como cartão no chat e a escolha voltou à sessão. | A disponibilidade depende da conversa e do provedor. Antigravity e outras versões precisam de evidência própria para a pergunta nativa. A decisão de escrita continua pelo painel. |

O adaptador usa o formato da resposta nas operações existentes. A navegação contextual mantém as duas consultas de inventário em paralelo e evita ambas quando falta foco. A leitura do contexto e do histórico não consulta o banco privado do Orca nem dispara sondas de chat, versão ou provedor durante a atualização do painel.

## Proveniência da resposta

Em 1.4.314, tanto o campo nativo quanto a CLI produziram entradas `role: user` no teste de laboratório. A leitura pública consultada não expôs recibo que atestasse autoria humana, identidade da pergunta e vínculo com a revisão. Uso de `role`, texto citado, marca temporal ou identificação da conversa é insuficiente para liberar escrita. A política existente continua exigindo a confirmação pelo painel, vinculada à versão e ao escopo. O manifesto mantém suas permissões atuais e dispensa a concessão de `history:read` nesta entrega.

## Referência reproduzível

`scripts/fixtures/legion-0.1.17/` contém uma exportação SQL do SQLite e os valores de `storage:own`, ambos sintéticos e gravados pelo código da revisão de referência. Os casos verificam instalação limpa, domínio personalizado, revisão anterior, seleção e rascunhos criados em paralelo, decisão aberta, histórico nativo e tentativa incerta com reserva. A regressão reconstrói o banco em diretório temporário, consulta o worker e verifica o estado e os efeitos. Uma tentativa sem recibo reconciliado mantém a reserva e nenhuma chamada de despacho é executada.

```sh
node --test scripts/compatibility.test.mjs scripts/plugin.test.mjs scripts/drafts.test.mjs scripts/recovery.test.mjs
```

Se for necessário reconstruir a fixture, extraia a revisão de referência em um diretório descartável e passe esse caminho a `node scripts/fixtures/legion-0.1.17/generate.mjs`. O script cria novas identidades sintéticas. Para comparar uma atualização com a referência, mantenha os arquivos já congelados e execute os testes sobre uma cópia deles.

O histórico consultado pelo laboratório não foi incluído no pacote de trabalho. A cobertura automatizada usa respostas simuladas do bridge e da CLI. A pergunta nativa e o MCP Apps foram observados no host de laboratório somente com Codex. Os testes locais do adaptador não substituem a validação visual no Orca 1.4.313 ou a prova de despacho supervisionado.

## Atualização e reversão do Fluxo

A abertura do SQLite acrescenta a tabela `delivery_changes` e gatilhos de inclusão e atualização em `jobs` e `domains`. Cada domínio mantém sua última sequência. A transação da mudança também grava esse sinal. Um rollback descarta ambos. O sinal indica o que reler e os eventos do job continuam sendo a fonte do histórico. Um aviso perdido, lacuna ou reinício exige reler o estado atual. A retomada não dispara trabalho.

Até a primeira gravação de uma equipe com alvos explícitos, o formato continua em `user_version=1`. Os corpos antigos e seus hashes ficam intactos. Antes de atualizar, reconcilie tentativas incertas e faça backup consistente do SQLite com WAL. Para recuar a interface, selecione **Resumo**. Enquanto o banco estiver em v1, a versão anterior pode reabri-lo mantendo a tabela e os gatilhos, que continuam registrando mudanças. Não restaure um backup sobre entregas em andamento. Em caso de corrupção, restaure em uma cópia e reconcilie efeitos e recibos posteriores antes da troca.

## Seleção de projetos e banco v2

A seleção cruza o cadastro local visível do bridge com as raízes de `repo list` e os identificadores duráveis de `project list` via `sourceRepoIds`. O grupo vem de `projectGroupId`. Diretórios em comum e nomes semelhantes não determinam a associação. Uma pasta sem cadastro Git elegível fica fora da contagem. A ausência de nome oficial preserva a prévia dos membros e a edição do nome da equipe. Um grupo incompleto perde a opção coletiva. Membros locais inequívocos continuam disponíveis individualmente. Inventário truncado de projetos impede confirmação.

Cada revisão nova guarda a ordem, o principal, o host, o projeto, a chave estável, o alias, o nome, a raiz canônica e o diretório Git comum. A troca de foco ou de grupo não muda uma execução. A confirmação relê a seleção, e o despacho revalida o cadastro e o checkout. Perfis, rotas e permissões permanecem vinculados à equipe. A seleção não concede acesso a pastas ancestrais nem estende políticas MCP. Os dados legados continuam resolvidos a partir da pasta e dos nomes originais.

1. Antes da primeira gravação, suspenda novos despachos, drene as execuções e reconcilie tentativas incertas e reservas. Faça backup consistente de `~/.orca/legion/state.sqlite` pela API de backup do SQLite, incluindo o conteúdo ainda no WAL. Preserve separadamente rascunhos, arquivos gerenciados e vínculos. Teste a restauração em outro diretório.
2. Atualize todos os processos que acessam a base, inclusive coordenadores. A primeira gravação com alvos explícitos verifica pendências e ativa `user_version=2` na mesma transação que a revisão e o recibo. Uma falha reverte o conjunto. Abrir a tela, ler ou editar uma equipe legada não migra a base.
3. Em v2, a versão antiga recusa a abertura. Gatilhos impedem gravações por conexões antigas ainda abertas. O formato das novas revisões impede que leitores antigos interpretem aliases como subpastas do principal. A integridade usa o hash do domínio. Corpos anteriores continuam intactos.
4. Restaurar uma revisão cria outra e mantém v2. Para recuar a interface, mantenha um leitor e coordenador compatíveis com v2. Não reduza o pragma manualmente. Para retornar ao binário v1, interrompa despachos, preserve a base atual, restaure o backup v1 em uma cópia separada e reconcilie recibos, entregas e efeitos externos posteriores antes de trocar as bases. Não repita aprovações ou despachos já consumidos. A reversão do plugin não restaura código dos projetos.

## Conteúdo fixado e banco v3

O banco passa à versão 3 só quando alguém confirma **Equipe → Fontes → Na equipe → Ativar nesta equipe** pela primeira vez no computador. Consultar uma fonte, comparar itens e ligar as sugestões não muda o esquema. O índice da fonte fica em `sources.sqlite`, separado e descartável.

A ativação espera reservas, tentativas, mensagens e publicações sem confirmação. Antes da troca, o Legion grava uma cópia em `~/.orca/legion/backups`, confere a integridade e compara as contagens. Se outro processo gravar nesse intervalo, a ativação é cancelada e nada muda.

Depois da troca, versões anteriores do Legion recusam o banco. Um coordenador antigo que já estava aberto é impedido de reservar e, portanto, de iniciar uma sessão. A mudança vale para todas as equipes do computador. As equipes que não ativaram o recurso continuam com o briefing de antes.

Para voltar a uma versão anterior, conclua as entregas, feche o Orca e guarde uma cópia do `state.sqlite` atual. Só então restaure o backup. Tudo o que foi gravado depois dele, incluindo aprovações e entregas, fica apenas na cópia guardada. Reconcilie commits e PRs feitos nesse período antes de repetir uma etapa. Não reduza `user_version` manualmente.

## Capacidade da equipe e reversão

O campo `settings.parallel` continua inteiro e passa a aceitar de 1 a 10 sessões por equipe, com padrão 3. O limite do computador vale para todas as equipes e permanece entre 1 e 16. As rotas continuam limitadas por nível a 1, 2, 2, 3 e 3 etapas. Elevar o teto da equipe permite distribuir vagas entre entregas independentes. Reduzir o teto preserva as reservas existentes e impede novas admissões enquanto não houver vaga. Após uma queda, confirme o encerramento das sessões antes de liberar reservas.

A alteração não migra o esquema SQLite v1 nem v2. Atualize os escritores antes de configurar mais de três sessões. Para reverter, salve cada equipe acima de três com teto de até três usando a versão nova, confira as revisões ativas e preserve o histórico. O validador antigo recusa editar ou restaurar configurações acima de três. A troca de binário não reverte dados nem remove a barreira de escrita das equipes com projetos distribuídos. Para recuperar um teto maior, volte à versão nova e restaure a revisão correspondente. O limite do computador e as preferências do painel são independentes dessa restauração.
