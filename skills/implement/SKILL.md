---
name: implement
description: Executar um plano aprovado em incrementos pequenos, preservando os contratos do projeto.
---

# Execução do plano

1. Relacione cada critério de aceite ao fluxo real, aos consumidores e aos testes existentes. Se a tarefa citar uma especificação, confira a revisão aprovada pelo canal autorizado. Compare as convenções do módulo afetado e reutilize as abstrações locais. Se a implementação exigir mudança de contrato fora do plano, pare a etapa afetada e devolva a decisão ao Orchestrator.
2. Implemente um comportamento de ponta a ponta por vez. Inclua os caminhos de erro e preserve compatibilidade durante a coexistência de versões. Justifique uma dependência nova pela necessidade concreta. Evite alterações incidentais de formatação, versões ou lockfiles.
3. Nas operações síncronas, confira latência, cancelamento, timeouts e liberação de recursos. Nas assíncronas, verifique ordenação, throughput, limites de concorrência, duplicação e recuperação. Refaça chamadas apenas quando o efeito for seguro ou puder ser reconciliado. Respeite a fronteira transacional e o dono dos dados.
4. Para mudanças persistentes, siga a sequência aprovada de migração e compatibilidade. Valide a retomada e a reversão em ambiente local isolado. Diferencie rollback de código e reparo de dados. Não execute operações contra produção.
5. Verifique cada incremento com o teste específico e o verificador de tipos aplicável. Confira o diff e a suíte relevante ao integrar as partes. Registre riscos residuais e sinais de observabilidade. Não invente resultados de performance ou cobertura.
