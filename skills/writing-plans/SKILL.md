---
name: writing-plans
description: Converter uma especificação em incrementos verificáveis por repositório, com compatibilidade, testes e recuperação.
---

# Plano de implementação

Ordene o trabalho pela dependência real entre contratos, dados e consumidores. Para cada incremento, indique repositório, componente ou arquivo, mudança esperada, pré-requisitos, critério atendido e verificação. Use comandos que existam no projeto. Identifique testes propostos e resultados esperados sem apresentá-los como executados.

Indique o que pode avançar em paralelo e o que precisa de sequência. Separe a escrita por worktree e isole bancos, filas, portas e outros recursos de teste. Se o contrato for compartilhado, defina a revisão que cada consumidor deve usar e como integrar os resultados.

Para mudanças persistentes, descreva a transição de esquema e dados, a coexistência de versões, a retomada idempotente de migrações interrompidas e a reconciliação. Defina os sinais para avançar, interromper ou reverter a implantação. Separe rollback do código de reversão ou reparo dos dados. Se a reversão de dados for inviável, explicite a alternativa e a decisão necessária antes da etapa irreversível.

Inclua as validações proporcionais ao risco, desde regressões locais até testes de contrato, concorrência, recuperação e carga. Especifique sinais de observabilidade para distinguir sucesso de degradação. Identifique dependências de CI e homologação. Não imponha durações, commits, ferramentas ou ambientes sem respaldo no projeto.

Devolva o plano ao solicitante para aprovação. Não execute comandos de implementação, testes com efeitos colaterais, publicação ou deploy.
