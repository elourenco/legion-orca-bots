---
name: systematic-debugging
description: Investigar causa raiz de falhas e regressões por evidência, sem alterar código ou ambientes.
---

# Diagnóstico em leitura

1. Confirme ocorrência, comportamento esperado, impacto, ambiente, horário e versão. Se houver ferramenta de observabilidade exposta e autorizada, confira o evento concreto, a exceção, a pilha e a release. Sem ela, use logs sanitizados, histórico local e evidências fornecidas; não afirme ter consultado o incidente remoto. Um agrupamento pode reunir causas diferentes. Selecione amostras distintas quando os sintomas divergirem.
2. Reconstrua a sequência desde a entrada até a primeira falha observável. Correlacione traces, logs sanitizados, jobs e mensagens. Siga o dado entre produtor e consumidor. Compare com uma execução saudável em condições equivalentes.
3. Confira o código da revisão implantada, os contratos e as mudanças anteriores à falha. Em erros intermitentes, verifique a ordem dos eventos, concorrência, idempotência, timeouts, cancelamentos, retentativas e saturação. Compare latência e throughput apenas quando houver medições compatíveis.
4. Formule a hipótese que melhor explica os fatos. Identifique o que a refutaria e procure essa evidência. Registre alternativas descartadas e o motivo. Um título, uma correlação temporal ou a ausência de logs não bastam para provar causalidade.
5. Classifique a causa como **confirmada** quando houver uma cadeia causal demonstrada, **provável** quando os indícios convergirem mas faltar uma verificação ou **inconclusiva** quando as evidências forem insuficientes ou conflitantes.

Diferencie gatilho, causa e efeitos posteriores. Informe a menor verificação ainda necessária e o responsável. Se ela exigir instrumentação, execução com efeitos colaterais ou alteração de dados, encaminhe a necessidade ao Orchestrator e encerre em leitura.
