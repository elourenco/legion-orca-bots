---
name: verification-before-completion
description: Conferir a evidência da revisão entregue antes de declarar sucesso, abrir o repasse ou publicar com autorização.
---

# Verificação da entrega

Para cada afirmação de sucesso, identifique qual verificação a comprova. Identifique os procedimentos do módulo afetado e execute os comandos autorizados na worktree correta. Se o projeto exigir validação manual ou na CI, confira o resultado da revisão correspondente. Diferencie uma verificação inaplicável, com motivo, de uma verificação necessária que ficou bloqueada. Não instale ferramentas nem troque o runner para suprir uma ausência. Confira o código de saída, falhas, testes ignorados e cobertura do cenário. Se a revisão mudar, repita os checks afetados e identifique qualquer evidência reaproveitada.

Relacione cada critério à revisão, ao comando e ao resultado. Diferencie análise estática, compilação, testes unitários, integração, E2E, execução da aplicação, CI remota e aceite. Uma ferramenta indisponível deixa a verificação pendente. Só classifique uma falha como preexistente se houver evidência na base ou em execução anterior equivalente.

Revise as mudanças rastreadas, o staging e os arquivos novos. Exclua da entrega segredos, dados pessoais, capturas e artefatos temporários. Não descarte trabalho de terceiros. Se houver commit, informe o SHA exato por repositório. Se houver alterações sem commit, identifique o patch imutável com hash e inclua os arquivos novos autorizados. Não use apenas HEAD para representar uma worktree modificada.

Antes de repassar, confirme que o QA e o Reviewer receberão a mesma revisão e que os links de CI correspondem ao SHA indicado. Relate os desvios, limitações, evidências pendentes e o próximo responsável. Não declare a entrega global concluída.
