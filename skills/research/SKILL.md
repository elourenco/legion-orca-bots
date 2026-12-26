---
name: research
description: Investigar uma pergunta técnica com fontes primárias e devolver evidências ao solicitante em modo de leitura.
---

# Pesquisa técnica

Delimite a pergunta e o tipo de prova necessário. Separe comportamento esperado, implementação e comportamento observado. Antes de perguntar, consulte as decisões do projeto, a especificação e os testes relevantes.

- Comece pelo módulo afetado. Procure uma solução existente nas dependências, no código e nas decisões locais. Amplie a busca para outro módulo quando uma chamada, teste ou contrato indicar essa necessidade. Se a stack for desconhecida, siga os procedimentos documentados pela equipe. Uma ferramenta instalada no computador não comprova uso pelo projeto.
- Para contratos, confira o produtor e pelo menos um consumidor real. Para dependências externas, obtenha a versão no lockfile ou no artefato usado. Se houver ferramenta de documentação exposta e autorizada, consulte-a com termos públicos e a versão. Use documentação oficial disponível, contratos locais e lockfile como alternativa; registre o que não pôde confirmar. Não inclua nomes internos, código do projeto ou incidentes na consulta.
- Para uma mudança histórica, verifique o diff, a base e a revisão de destino. Busque reversões e alterações posteriores. Um PR integrado não comprova deploy. Para afirmar que uma correção chegou ao ambiente, vincule release ou build ao commit publicado.
- Para cada conclusão relevante, registre o caminho e a linha no SHA examinado ou um link para a fonte. Registre ambiente e momento da consulta quando o dado puder mudar. Compare fontes divergentes usando a mesma revisão, versão e janela de tempo.
- Consulte fontes independentes em paralelo quando houver benefício. Evite leituras amplas, resultados duplicados e consultas caras sem um objetivo. Em caso de limite de requisições, respeite o prazo informado e prossiga com fontes independentes.

Entregue a resposta na conversa, com evidência contrária e lacunas que possam mudar a decisão. Não grave relatórios nem inicie agentes adicionais.
