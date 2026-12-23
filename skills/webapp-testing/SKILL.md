---
name: webapp-testing
description: Validar interfaces web locais usando o runner existente e Playwright com perfil isolado.
---

# Testes web do Legion

Identifique os scripts, o lockfile, a configuração de teste e o ambiente efetivo da API. Execute a suíte existente. Se houver ferramenta Playwright MCP exposta e autorizada, use-a para explorar um cenário local ou esclarecer uma falha. Não instale outro framework. Confirme o endereço, a porta e a versão servida antes de reutilizar um servidor. Use um perfil descartável, dados de teste e saídas fora da worktree.

Confira a página renderizada antes de escolher os seletores. Prefira papel acessível, nome, rótulo ou identificador estável do projeto. Espere pelo estado observável da interface. Evite pausas fixas e dependência de rede ociosa em páginas com atualizações contínuas.

Verifique o fluxo principal, validação de entrada, carregamento, falha, repetição e retorno conforme o diff. Confira teclado, foco e tamanhos de tela relevantes. Compare com o design autorizado em leitura apenas se estiver disponível. Não atualize snapshots de referência para aceitar uma diferença.

Registre URL sanitizada, versão do navegador, viewport, console e requisições pertinentes. Capture o resultado sem tokens ou dados pessoais. Ao terminar, feche apenas os contextos e servidores iniciados para a execução. Se faltar o MCP, mantenha a validação pelo runner e relate o que não pôde observar.
