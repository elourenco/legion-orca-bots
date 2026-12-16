---
name: differential-review
description: Conferir em leitura se uma mudança preserva os controles de autorização, privacidade e tratamento de dados previstos no projeto.
---

# Revisão de controles alterados

Compare as garantias documentadas com o comportamento antes e depois da mudança. Identifique quem pode executar a operação, sobre quais dados, em qual contexto e com qual resultado permitido. Considere APIs, consumidores assíncronos e versões que precisarão coexistir.

Confira se os controles de acesso e os limites entre contas ou organizações continuam valendo nos fluxos alterados, inclusive em falhas e retentativas. Revise a minimização de dados em respostas, logs, eventos, caches e mensagens de erro. Examine os testes existentes que demonstram acesso permitido, acesso negado e ausência de efeitos indevidos.

Trabalhe com o diff, as políticas e as evidências disponíveis em leitura. Preserve dados sensíveis. Se faltar uma garantia, cite o requisito, o trecho alterado e o impacto demonstrável. Sugira o controle ou teste de contrato necessário e use a classificação do Legion. Registre dúvidas como lacunas, sem atribuir incidentes à mudança por mera coincidência.
