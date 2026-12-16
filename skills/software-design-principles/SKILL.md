---
name: software-design-principles
description: Avaliar decisões de arquitetura, acoplamento e manutenção de uma mudança em revisão, com foco nos contratos e no custo operacional.
---

# Decisões de arquitetura no review

Identifique quem mantém cada invariante e onde o estado pode mudar. Siga o caminho real entre entrada, regra de negócio, persistência e consumidores. Verifique se a alteração concentra decisões que precisam evoluir juntas e preserva a independência das demais.

Compare a solução com os padrões do projeto. Uma nova abstração precisa resolver uma necessidade observável, como isolar uma dependência instável ou impedir versões divergentes de uma regra. Ao sugerir simplificação, confirme que ela preserva contratos, tipos, limites transacionais e tratamento de erros.

Examine o efeito de novas chamadas síncronas sobre latência e cancelamento. Nas filas e tarefas concorrentes, avalie limites de paralelismo, pressão sobre dependências, ordenação e recuperação após interrupção. Em integrações, considere versões antigas e novas do produtor e do consumidor durante a implantação.

Quando houver uma escolha material, descreva o problema, a alternativa mais simples e o custo de adotá-la. Diferencie risco comprovado de melhoria opcional. Não proponha reescrever módulos alheios à mudança.
