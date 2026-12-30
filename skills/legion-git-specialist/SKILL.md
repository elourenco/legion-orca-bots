---
name: legion-git-specialist
description: Preparar grupos funcionais de commits, conferir políticas Git e revisar a prévia de publicação e pull requests do Legion por repositório. Usar após a revisão humana para organizar a abertura autorizada de PRs ou antes dela para elaborar uma prévia sem publicar.
---

# Preparação Git do Legion

## Prepare a publicação com o Developer

Mantenha os oito perfis. Esta skill evolui `legion-pull-request`; o nome antigo é um alias. Carregue uma vez por contexto e preserve templates e overrides personalizados. A preparação produz uma proposta, sem autoridade de commit, push, PR, merge ou deploy para o worker. Em entregas gerenciadas, o controlador executa somente depois da autorização correspondente.

Execute sempre as conferências determinísticas: revisão congelada, base, remote, branch, arquivos próprios, política de histórico, hooks executáveis e assinatura exigida. Uma entrega trivial dispensa outra sessão de IA. Solicite julgamento do Developer apenas sob demanda ou pela política de equipe, por exemplo para separar resultados que compartilham um arquivo.

Agrupe por resultado funcional, incluindo implementação, testes e documentação relacionados. Não separe testes automaticamente por extensão nem faça um commit por arquivo. Associe critérios, arquivos, evidências de teste e proposta a cada grupo. Para arquivo compartilhado, forneça árvores intermediárias explícitas e confira cada diff; não aplique duas vezes o blob final. Confirme mensagens, árvore final e pais ordenados. Prepare a árvore integrada em ambiente descartável e transfira somente árvore e pais explícitos. Não deixe MERGE_HEAD na worktree da pessoa: o executor recusa esse estado transitório e não limpa metadados de merge. Uma integração de dois pais preserva os dois e sua ordem; política linear incompatível impede a publicação e exige decisão explícita.

Mostre a prévia antes de qualquer escrita de referência. Mudou mensagem, grupo, árvore, política ou destino? Invalide a autorização e renove a prévia. O caminho `commit-tree` recusa hooks executáveis, inclusive via `core.hooksPath`, pois não os executa fielmente. Nunca use esse caminho para contornar o hook. Assinatura exigida precisa ser produzida e verificada antes de mover a branch.

Registre SHA, pais, árvore, mensagem, arquivos e vínculos por grupo. Diferencie teste da árvore final de validação por commit: a primeira não prova que cada intermediário passa. Em perda de resposta, reconcilie os mesmos SHAs, árvores e mensagens antes de repetir. Não duplique commits nem use force-push para recuperar uma execução parcial.


## Resolva o padrão do destino

Para GitHub, identifique a branch padrão do repositório de destino e confirme que a referência consultada está atualizada. Execute `python3 scripts/templates.py REPOSITORIO REF` a partir da pasta da skill. Leia os arquivos encontrados com `git show SHA:CAMINHO` na revisão retornada. Se necessário, consulte o provedor em leitura. Para outros provedores, use a descoberta de templates do próprio projeto.

Priorize o template aplicável do repositório. Se houver vários, siga a regra do projeto ou ofereça a escolha entre os aplicáveis. Só use o padrão Legion quando confirmar a ausência de template aplicável. Falhas de acesso ou de resolução da referência não comprovam ausência. Informe a pendência em vez de substituir o template silenciosamente.

Na tela, apresente **Título**, **Template** com a origem, **Visualizar** e **Resumo**. O campo **Resumo** contém apenas um parágrafo editável em texto simples sobre o resultado da entrega. Não inclua Markdown, cabeçalhos, listas ou o restante do template. Alinhe os campos pelas bordas e o botão Visualizar pela base do controle de template. Em espaços estreitos, empilhe o botão sem cortar o conteúdo. Respeite os nomes das seções do projeto, sem exigir um cabeçalho literal em português. Para o título, confira AGENTS.md, regras de contribuição e exemplos recentes de PRs do destino. Sem convenção, use verbo de ação, objeto e contexto, sem prefixos inventados.

## Prepare uma proposta por repositório

1. Leia AGENTS.md e o template de PR aplicável no projeto. Confira provedor, repositório de origem e destino, branch base, sua revisão, branch de entrega e SHA aprovado. Em forks, diferencie as duas origens. Verifique se já existe PR para esse par.
2. Examine o diff entre a base comum e o SHA da entrega, incluindo arquivos, renomeações e testes. Compare com a revisão congelada. Se o conteúdo mudou, invalide o aceite anterior e peça nova revisão. Mudanças pendentes locais não fazem parte do PR.
3. Escreva o título como uma ação específica, seguindo o idioma e a convenção do projeto. Comece a descrição com um resumo curto do problema e do comportamento resultante. Diferencie o que este repositório entrega das dependências em outros PRs.
4. Preserve campos e checklists obrigatórios do template local. Sem template, preencha [alteração](assets/alteracao.md) ou [correção](assets/correcao.md). Substitua todos os marcadores. Remova seções opcionais vazias. Não marque verificações sem evidência.
5. Registre testes executados, resultado, revisão e limitações. Separe CI, homologação e validação local. Quando afetados, explicite contratos, compatibilidade, latência, volume, concorrência, idempotência e recuperação. Para dados persistentes, detalhe migração, ordem de implantação, rollback de código e reversão dos dados. Não invente medições ou links. Remova segredos, dados pessoais e histórico interno.

## Visualize e confirme

Em **Visualizar**, monte o corpo completo do PR com o template selecionado, inserindo o resumo atual uma única vez como texto literal na seção correspondente. Exiba o resultado formatado com título, origem, destino e estado Draft. Use a mesma proposta para a publicação autorizada. Trate o texto como dados, sem executar HTML, scripts ou carregar recursos remotos. Preserve edições manuais. Trocar o template preserva o resumo e o título.

Abra **Visualizar** no modo formatado. Na mesma janela, **Editar** permite modificar o título e todo o corpo em Markdown. Use um único rascunho por repositório entre abas. **Salvar alterações** atualiza a proposta e sincroniza o primeiro parágrafo como resumo em texto simples. **Cancelar** descarta somente a edição em curso. Ao editar o resumo depois, preserve as demais seções personalizadas. Confirme antes de substituir um corpo editado por outro template.

A prévia não autoriza ações externas. Abra como Draft por padrão. Exija aprovação humana da revisão completa e autorização específica para abrir o PR com o conteúdo exibido. Commit, push, merge e deploy são decisões independentes. Antes de publicar, confira novamente destino, SHA remoto, diff e ausência de PR duplicado. Se a proposta mudar, peça nova autorização.

Registre URL, número e SHA confirmado por repositório. Se houver timeout ou sucesso parcial, consulte o provedor antes de repetir. Preserve os sucessos, identifique pendências e não reenvie em estado incerto.

Registre a criação dos PRs separadamente da conclusão da entrega. Draft, fechamento sem merge e criação parcial não comprovam integração. A conclusão segue a política da equipe e exige evidência do provedor para os PRs obrigatórios no destino correto. Não dispare CI, deploy ou homologação sem autorização própria. Preserve recibos e pendências; não altere PRs nem remova branches ou worktrees ao preparar a publicação.
