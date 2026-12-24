---
name: to-spec
description: Sintetizar requisitos e critérios de aceite a partir da demanda, dos contratos e das evidências disponíveis, em leitura.
---

# Especificação

Comece pelo problema observado, por quem é afetado e pelo resultado pretendido. Cite a fonte e a revisão. Use a terminologia do domínio e respeite as decisões de arquitetura vigentes. Se o pedido contradisser o comportamento atual, identifique a diferença e o impacto.

Delimite o que muda e o que permanece fora do escopo. Descreva entradas, saídas, estados, erros, permissões e efeitos observáveis nas fronteiras alteradas. Registre os invariantes e explique como os consumidores existentes continuarão funcionando. Não invente endpoints, identificadores, valores, limites de desempenho ou requisitos.

Converta cada requisito em um critério observável, com condição inicial, ação e resultado esperado. Cubra o fluxo principal, os limites e as falhas relevantes. Marque suposições e questões materiais em aberto. Se já houver uma especificação aprovada, complemente somente as lacunas.

Dê um número a cada requisito e a cada critério, para que o plano, os testes e a revisão falem do mesmo item. Use títulos `### R1 · Nome curto` e itens `- **R1.1** Quando…, então…`. Não reaproveite o número de um critério removido. Numa mudança pequena, um requisito com um ou dois critérios basta: não alongue o texto para preencher o formato.

Para cada questão que muda o resultado, crie em `## Perguntas` o item `- [ ] Q1 Pergunta?` com as opções recuadas e o critério que cada uma cria: `  - Só produtos → R1.3 O desconto vale só para os produtos.` Ponha a recomendada primeiro.

Entregue a especificação na conversa. Não crie arquivos, tickets ou comentários. Se o pedido terminar na especificação, pare nessa etapa.
