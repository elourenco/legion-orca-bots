# Política local de MCPs

O Legion lê o arquivo privado ~/.orca/legion/mcp.json, versão 1, pertencente ao usuário da sessão e com permissões 0600. Cada entrada vincula o nome de integração selecionado no painel a perfis, checkouts canônicos e ferramentas explicitamente permitidos.

```json
{
  "version": 1,
  "servers": [
    {
      "id": "catalogo",
      "name": "Catálogo",
      "profiles": ["researcher"],
      "workspaces": ["/caminho/canonico/do/checkout"],
      "command": "/usr/local/bin/mcp-catalogo",
      "args": ["--stdio"],
      "env": [],
      "tools": [
        {
          "name": "describe",
          "inputs": ["reference"],
          "fixed": { "project": "atlas" }
        }
      ],
      "probe": {
        "name": "describe",
        "arguments": { "reference": "projeto" }
      }
    }
  ]
}
```

Use o executável local pelo caminho absoluto. A lista `inputs` define os campos livres e `fixed` define os valores que a sessão recebe do arquivo privado. Para o GitHub, configure uma credencial com acesso somente leitura e informe `toolset` em cada ferramenta, de acordo com os toolsets do perfil. Integrações que usam credenciais podem referenciar variáveis com prefixo `LEGION_MCP_` em `env`. Mantenha seus valores no ambiente local.

O campo `probe` é opcional. Escolha uma consulta de leitura identificada pela ferramenta e fixe os argumentos neste arquivo. A ação **Testar** usa os mesmos limites de ferramenta, perfil, checkout e argumentos de uma sessão. **Operacional** indica que a consulta configurada terminou sem erro e retornou texto válido. **Sem confirmação** indica que o servidor enumerou ferramentas e não executou uma consulta de prova. O painel recebe o estado e uma mensagem, sem o conteúdo consultado.
