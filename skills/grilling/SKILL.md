---
description: Identificar decisões materiais em aberto e fazer apenas as perguntas que afetam o plano.
metadata:
    github-path: skills/productivity/grilling
    github-ref: 688f28b1fffc493a91d0d92f4a41ec1a8a853194
    github-repo: https://github.com/mattpocock/skills
    github-tree-sha: 0c1baffd5df8c711b6cb2c68948d671fbfa745fb
name: grilling
---

# Decisões do plano

Leia primeiro o pedido, as respostas já dadas, o glossário, os ADRs, os contratos e os testes. Confronte a proposta com um cenário concreto de uso e um cenário de falha relevante. Se uma fonte resolver a dúvida, registre a evidência e prossiga.

Pergunte apenas quando a resposta alterar um contrato, o escopo, o aceite, o risco ou o custo de reversão. Para detalhes reversíveis, siga o padrão do projeto e explicite a premissa se ela afetar a entrega. Se nenhuma decisão material restar, conclua sem pedir confirmação adicional.

Agrupe as decisões independentes numa rodada curta. Para cada uma, descreva a escolha, recomende uma opção, explique o impacto e indique o que muda com a alternativa. Aguarde a resposta antes de assumir decisões dependentes. Continue a investigação que não depende delas.

Antes de concluir, confira se as decisões dependentes têm evidência ou resposta. Se ainda faltar um fato que possa alterar o plano, registre a lacuna e a verificação necessária. Reavalie apenas as partes afetadas pelas respostas. Se a decisão alterar o domínio ou um ADR, indique a atualização necessária ao Technical Writer. Não edite documentos. A confirmação de um requisito não equivale à aprovação do plano.
