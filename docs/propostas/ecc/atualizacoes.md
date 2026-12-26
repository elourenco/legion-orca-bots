# Atualização das skills do Legion

[Plano de implementação](plano.md) · [Créditos no pacote](../../../skills/NOTICE.md) · [Nota da versão candidata](../../../releases/skills-agnosticas.md)

Em 26/12/2026, a base [1.0.14](https://github.com/elourenco/legion-orca-bots/commit/2ed5b1e7888ec824fd396d0e07da4f430b18d1a6) tinha 40 skills. A candidata local 1.0.15 atualiza oito, preserva os 40 IDs e mantém as associações dos perfis. Esta página trata só do conteúdo dessas skills. A integração com fontes externas entrou depois, na mesma candidata, e vem desligada. Consulte o [estado da implementação](plano.md#estado-da-implementação).

## Mudanças aplicadas

| Skill | Origem verificada e mudança |
| --- | --- |
| [diagram-design](../../../skills/diagram-design/SKILL.md) | [Comparação entre a base e 2.6.283](https://github.com/cathrynlavery/diagram-design/compare/649625125295c9befca4151a6c06838d2f735fd4...aadb0331b392a43329d6bae45f5976e22a519a24). Dos 37 caminhos alterados na skill, foram incorporados 35, incluindo dois guias extraídos do arquivo principal, exemplos e verificadores. O script de envio de issues e seu guia ficam de fora. Mantidas a licença MIT, a leitura pelo Planner e a escrita limitada do Technical Writer. |
| [code-review](../../../skills/code-review/SKILL.md) | A revisão de trabalho local distingue staging, modificações fora dele e arquivos novos. Mantida a revisão do SHA ou patch indicado pelo Legion. Removido o limite artificial de palavras dos dois eixos de análise. |
| [grilling](../../../skills/grilling/SKILL.md) | Confere dependências das decisões e identifica fatos pendentes antes de concluir o planejamento. A investigação independente pode prosseguir. |
| [handoff](../../../skills/handoff/SKILL.md) | Inclui o horário e o fuso do repasse. Mantidos o canal do Orca e a reconferência de estados mutáveis. |
| [implement](../../../skills/implement/SKILL.md) | Confere a versão da especificação vinculada e as convenções do módulo. Nenhuma autorização de commit é acrescentada. |
| [tdd](../../../skills/tdd/SKILL.md) | Exige evidência independente para os dados, erros e efeitos de mocks e registra a lacuna quando uma simulação não foi conferida. |
| [research](../../../skills/research/SKILL.md) | Busca progressiva com prioridade ao projeto, seguindo chamadas e contratos mesmo sem reconhecer a stack. |
| [verification-before-completion](../../../skills/verification-before-completion/SKILL.md) | Distingue falta de ferramenta e verificação inaplicável. Preserva o procedimento da equipe, incluindo aceite manual e CI quando exigidos. |

As cinco adaptações entre `code-review` e `tdd` usam [mattpocock/skills no commit 688f28b](https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194), posterior à [tag v1.3.2](https://github.com/mattpocock/skills/releases/tag/v1.3.2). `grill-me` permanece com a mesma árvore. Os dois últimos procedimentos aproveitam os métodos do [ECC 2.2.3](https://github.com/affaan-m/ECC/tree/88e768f5966094ce7ee163d205ce61c0a566ae31/skills), sem copiar o instalador ou exigir novas ferramentas.

## O que fica preservado

Os dez procedimentos `legion-*` são específicos do produto. Os outros 22 IDs mantidos são procedimentos locais ou adaptações. Uma referência metodológica sem revisão anterior registrada não permite concluir se houve uma atualização específica desde a adaptação. Assim, não tratamos o conteúdo local como uma cópia desatualizada por divergir do upstream.

| Procedimentos mantidos | Fontes conferidas e motivo |
| --- | --- |
| `grill-me`, `to-spec`, `writing-for-agents` | [Matt Pocock](https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194). Preservar planejamento em leitura, perguntas agrupadas e escrita autorizada. |
| `developer-debugging`, `systematic-debugging`, `writing-plans`, `software-design-principles` | [obra/superpowers](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195) e procedimentos próprios. Preservar a distinção entre diagnóstico em leitura e implementação autorizada. |
| `design-critique`, `accessibility-review`, `design-handoff`, `design-system-management`, `user-research`, `ux-writing` | [anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins/tree/cda82fc853026cda5cfac488ea6d931cf5c89859). Os nomes locais continuam válidos mesmo quando a fonte usa `design-system` e `ux-copy`. |
| `frontend-design`, `doc-coauthoring`, `webapp-testing` | [anthropics/skills](https://github.com/anthropics/skills/tree/719bc4d770751e89b8937629f83a2f87bcdef070). Manter runner, idioma, padrões do projeto e limites do papel. |
| `design-taste-frontend`, `impeccable`, `figma-design-context` | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill/tree/033b4aa63209158a6a8dd90c8a20bc2e782efbca), [pbakaus/impeccable](https://github.com/pbakaus/impeccable/tree/dc775dfbdb7befc366acaf7f4b7db6e7532e143e) e [Figma MCP](https://developers.figma.com/docs/figma-mcp-server/). Preservar referências autorizadas, sem importar comandos de setup ou conceder escrita. |
| `differential-review`, `detox-skill`, `qa-report` | [trailofbits/skills](https://github.com/trailofbits/skills/tree/c8b882174a4a67ef0ff56ea9eb1f02fd62e764e5), [lambdatest/agent-skills](https://github.com/lambdatest/agent-skills/tree/871e5eedaa9daba1f92319d13658027bbeccd7f9) e [compozy/compozy](https://github.com/compozy/compozy/tree/278c44594a052192e3ec05b32c3b3b98d7154355). Preservar o contrato de parecer, os ambientes de teste isolados e a ausência de dependência obrigatória de serviços externos. |

## Compatibilidade e validação

- Todas as 40 entradas passaram pela validação de Markdown. Os sete perfis de especialistas prepararam briefings locais com as seleções de referência e permissões sintéticas de leitura. Isso não inicia um worker nem comprova o comportamento de um modelo.
- Para os diagramas, a importação no modo `balanced` usa nove nós em vez de doze. A exportação pelo servidor MCP empacotado passa a recusar diagramas reprovados nos verificadores. O serviço não foi instalado nem ativado. Dez exemplos passaram nas verificações locais de conteúdo e geometria. A exportação SVG sem fontes externas foi validada, assim como a preservação do arquivo anterior após recusa.
- A validação do ZIP confere os guias referenciados pelo Planner e pelo Technical Writer e rejeita a inclusão do envio de issues. O worker nativo ainda recebe somente o Markdown. O empacotamento de recursos no ZIP não prova a resolução de referências relativas na sessão do worker. O incremento I4 trata essa diferença.
- Os conteúdos selecionados pelo nome do pacote passam a refletir a nova versão quando o plugin atualizado os lê. Overrides do domínio continuam prevalecendo. O conjunto de habilidades não muda, mas uma nova tentativa pode receber texto diferente. Para atualizar um ambiente real antes de I4, concluir ou reconciliar as entregas dependentes da versão anterior. Não substituir cópias de bots ou arquivos locais modificados sem comparar as versões.
