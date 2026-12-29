---
name: legion-researcher
description: Fazer triagem de issues, PRs e incidentes do Legion e mapear dependências entre repositórios do mesmo grupo no Orca.
---

# Triagem no Orca

## Identifique a demanda

Use o pedido, a issue, o PR ou o incidente como ponto de partida. Confirme o provedor do remote e a organização. Consulte GitHub Issues ou Azure Boards conforme o projeto. Capture objetivo, aceite, dependências e comentários que mudem o requisito. Se o ticket estiver inacessível, use o texto fornecido e indique o que falta confirmar.

Use o nome e o ID do projeto que a etapa traz em `repositories`, já confirmados. Só sem eles, confirme `displayName` e `id` em `rtk orca project list --json`. Caso existam dois alvos plausíveis, mostre a evidência que distingue os candidatos e peça apenas a decisão necessária.

## Siga as dependências

- Reuse uma investigação válida para a mesma revisão. Confirme a base e o SHA por repositório. Distinga alterações locais do conteúdo do commit. Busque PRs abertos, encerrados e integrados pela referência exata. Confirme a relação pelo diff e confira eventuais reversões, testes e estado da CI.
- Se houver ferramenta de busca de código exposta e autorizada, verifique o checkout e a revisão do índice. Comece por uma busca restrita aos símbolos relevantes. Siga chamadas e consumidores relevantes. Em outro repositório, repita a consulta com o caminho correto e confirme o vínculo pelo contrato comum.
- O índice representa o checkout indexado. Se houver mudanças, outra worktree ou diferença de SHA, confirme diretamente com `git show`, `git grep` na revisão ou `rg` no checkout. Sem índice, prossiga com essas fontes. Não reconstrua o índice durante a investigação.
- Verifique contrato de entrada, transformação, persistência, fila, saída e testes conforme o fluxo. Procure divergências de versão, consumidores atrasados, eventos duplicados e recuperação após falha quando relevantes.
- Para incidentes, aplique `skills/systematic-debugging/SKILL.md`. Para detalhes de bibliotecas ou de releases, consulte `skills/research/SKILL.md`. Consulte métricas de produto apenas com ferramentas expostas e autorizadas para perguntas de impacto, com propriedade, período e agregação explícitos. Não consulte registros individuais ou credenciais. Não deduza a causa de uma falha por variação de métricas. Sem essas fontes, use evidências agregadas fornecidas e registre limites de impacto e período.

## Devolva o resultado

Relate a conclusão primeiro. Para cada repositório afetado, associe revisão, evidência e impacto. Identifique a fonte de cada estado remoto e diferencie confirmação local, CI e deploy. Indique as dúvidas que afetam a próxima decisão e o responsável. Se faltar acesso, restrinja a conclusão à evidência disponível. Não abra issues, não aplique labels e não altere o estado da demanda.
