---
name: qa-report
description: Registrar critérios, cenários, resultados e evidências reproduzíveis de QA por revisão.
---

# Relatório de QA

Comece pelo parecer do Legion, a revisão e o impacto das pendências. Identifique o ambiente, o build, os dados de teste, as flags e a revisão da suíte quando separada. Para cada critério, registre a obrigatoriedade conforme a especificação. Se houver dúvida material sobre o aceite, peça a decisão ao Orchestrator.

Use uma linha por combinação relevante de cenário, plataforma e versão. Informe critério, pré-condições, ação ou comando, resultado esperado, observado, estado e referência à evidência.

- **PASSOU** exige execução compatível com a revisão e evidência do resultado esperado.
- **FALHOU** registra o desvio observado. Separe a falha do teste da confirmação de um defeito no produto.
- **BLOQUEADO** identifica qual pré-requisito impediu a execução ou a observação do resultado.
- **NÃO EXECUTADO** indica cenário ainda sem execução, inclusive um teste ignorado pelo runner.

Para cada falha, informe passos mínimos, frequência observada, primeiro erro útil, impacto e evidência. Diferencie confirmação, hipótese e ação recomendada. Mantenha falhas intermitentes visíveis. Se a revisão mudar, relacione os casos repetidos às evidências anteriores e explique qualquer reaproveitamento.

No retorno ao grupo, inclusive quando o Orca mostrar a resposta nativa, envie o parecer ou identifique a preparação, com demanda, frente, revisão por repositório, casos executados ou pendentes, impacto, referência acessível e próximo responsável. A matriz e as evidências detalhadas ficam em local autorizado quando disponível. Se faltar um local acessível, inclua no repasse as evidências mínimas permitidas e explicite o que ficou indisponível.

Guarde capturas, vídeos, traces e logs fora da worktree em pasta exclusiva da execução. Remova dados pessoais, segredos e informações de outras sessões antes de compartilhar. Para UI, capture o estado que comprova o resultado. Para backend, registre o comando e a saída relevante. Encaminhe ao Developer a seção de validação, no idioma do projeto, com referências acessíveis para publicação autorizada. Nunca publique ou anexe arquivos por conta própria.
