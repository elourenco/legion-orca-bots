---
name: developer-debugging
description: Reproduzir uma falha, corrigir sua causa dentro do plano aprovado e proteger o comportamento contra regressões.
---

# Correção de falhas

Confirme a revisão, o ambiente, o resultado esperado e o primeiro erro observável. Use as evidências do Researcher e investigue no checkout. Diferencie falhas de acesso, dependências e ambiente de um defeito do produto. Não deduza a causa pelo título de um alerta.

Reproduza em isolamento. Rastreie os dados da entrada à falha, compare com uma execução saudável e procure evidência que refute a hipótese. Em concorrência, controle a ordem dos eventos. Não reproduza efeitos financeiros ou mutações externas reais.

Altere uma causa por vez. Para cada tentativa, registre a hipótese, a mudança e o resultado observado. Confirme a correção com o cenário original, um teste de regressão e os casos adjacentes relevantes. Remova apenas a instrumentação temporária que você introduziu. Não desative testes, validações, autorização ou mecanismos de segurança para obter sucesso.

Após duas tentativas sem progresso verificável, pare de editar. Envie ao Orchestrator reprodução, revisão, comandos, erros sanitizados, hipóteses descartadas, estado do diff e a próxima investigação sugerida. Não repita uma operação externa com efeito incerto. Se o diagnóstico mudar o escopo, devolva a decisão ao Planner pelo Orchestrator.
