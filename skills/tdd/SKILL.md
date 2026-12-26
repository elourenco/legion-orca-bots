---
name: tdd
description: Proteger comportamento observável com testes incrementais de contrato, regras de negócio e regressões.
---

# Testes orientados ao comportamento

Escolha uma entrada pública e um resultado que o usuário ou consumidor perceba. Use o runner e os padrões do projeto. Para uma regressão, escreva o menor caso que reproduz a falha e confirme que ele falha pelo motivo esperado. Se o cenário passar antes da mudança, investigue se o teste observa o caminho correto.

Implemente a mudança mínima para esse caso, execute o teste e só então refatore. Repita com o próximo comportamento. Prefira verificar resultados e invariantes a acoplar o teste à ordem das chamadas internas. Substitua dependências externas na fronteira. Confira se os dados, erros e efeitos simulados correspondem à versão usada. Use uma fonte independente da implementação em teste, como o contrato publicado, os tipos do provedor, uma resposta sanitizada ou um teste de contrato. Se não puder confirmar a simulação, indique a lacuna antes de concluir que a integração funciona.

Quando relevantes, cubra reentrega, requisições concorrentes, resposta perdida, cancelamento, retomada após interrupção e sincronização offline. Use relógios controlados e sincronização determinística. Evite esperas arbitrárias e recursos compartilhados entre testes.

Para ajustes visuais ou mecânicos, escolha uma verificação proporcional, como uma captura local, teste de interação ou checagem estática. Se a falha original não puder ser reproduzida com segurança, documente a limitação e a alternativa usada.
