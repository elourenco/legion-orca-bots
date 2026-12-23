# Política local de MCPs

## Servidores HTTP do Orca

O painel usa `orca mcp connect <id> --agent <agente> --environment local` no checkout confirmado para listar as ferramentas de leitura. O Orca gerencia a conexão HTTP e a autenticação. O comando foi verificado na CLI 1.4.319. Sem suporte ou acesso, a listagem falha sem apagar escolhas.

No editor, selecione o servidor, o projeto e as ferramentas. A listagem não executa consultas de negócio. O filtro considera as indicações de leitura do servidor, exclui operações declaradas destrutivas e exige parâmetros obrigatórios escalares. Use servidores confiáveis e credenciais de leitura restritas à conta e aos dados do projeto.

O especialista roda como worker nativo. O Legion confere identidade, transporte e exclusões do agente para montar o briefing. A seleção por projeto orienta o agente, mas quem entrega e controla o acesso às ferramentas é o Orca. O painel não altera as permissões do host. Vínculos anteriores por nome mantêm o escopo do perfil. Novas escolhas do setup usam a identidade do servidor quando fornecida pelo Orca. Uma seleção HTTP identificada sem ferramentas para o projeto fica fora do briefing. A verificação no painel não comprova execução no worker.

## Diagnóstico de servidores stdio com política local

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

O campo `probe` é opcional. Escolha uma consulta de leitura identificada pela ferramenta e fixe os argumentos neste arquivo. A ação **Testar** usa os limites de ferramenta, perfil, checkout e argumentos dessa política local. **Operacional** indica que a consulta configurada terminou sem erro e retornou texto válido. **Sem confirmação** indica que o servidor enumerou ferramentas e não executou uma consulta de prova. O painel recebe o estado e uma mensagem, sem o conteúdo consultado.

## Compatibilidade e recuperação

Uma seleção identificada guarda origem, host local, identificador, transporte e nome no perfil. Comandos e credenciais permanecem fora do domínio. Um vínculo Orca, inclusive HTTP, não é convertido em uma política stdio por coincidência de nome. Para o GitHub, um perfil com toolsets restritos exige política local porque a listagem HTTP não comprova a associação de cada ferramenta ao toolset. O broker recusa integrações identificadas como Asaas enquanto não houver garantia técnica de leitura.

O histórico anterior permanece acessível. A primeira gravação com vínculos identificados usa um envelope versionado que leitores antigos recusam. Antes de voltar a uma versão antiga, mantenha o leitor novo, confira o histórico de perfis e rascunhos e remova os novos vínculos em uma revisão própria ou restaure uma revisão anterior compatível após conferir alterações posteriores. Preserve uma cópia do armazenamento. Revisões históricas no formato novo ainda exigem o leitor novo. Não remova os identificadores manualmente para converter uma preferência em acesso por nome.
