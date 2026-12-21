# Equipe e perfis

[Legion](../README.md) · [Plugin](plugin.md) · [Orquestração](orquestracao.md) · [Instalação offline](instalacao.md)

Cada domínio admite um orquestrador vinculado a um cadastro individual do Orca. Os especialistas são perfis de sessão, selecionados pelas etapas da rota ou nas ações de atribuição permitidas. A identidade compartilhada da equipe fica no domínio.

## Comece com o Orchestrator

1. Em **Equipe → Novo domínio**, informe a pasta que contém os repositórios e os nomes das pastas de cada projeto.
2. Vincule um cadastro local disponível ou salve sem vínculo para simular. Use **Equipe → Diagnóstico → Conferir projetos** para comparar os projetos com o inventário do Orca.
3. Em **Ativação**, prepare e aplique o [instalador offline](instalacao-dominio.md). Reabra o Orca e confirme uma nova conversa individual com o orquestrador.
4. Confira as restrições dos especialistas antes de despachar. Os workers usam as contas do Orca; o acesso ao modelo é conferido quando o worker começa. [Provedores](provedores.md)

## Perfis de referência

| Perfil | Função |
| --- | --- |
| Orchestrator | Qualifica a demanda, organiza etapas, acompanha decisões e confere o aceite. |
| Researcher | Investiga lacunas e registra evidências com acesso de leitura. |
| Product Designer | Define ou verifica critérios de experiência quando a rota exige. |
| Planner | Especifica o escopo, o aceite e o plano para revisão. |
| Developer | Produz a implementação no escopo aprovado. |
| Technical Writer | Registra a documentação ou a evidência solicitada pela rota. |
| QA Engineer | Verifica os critérios de aceite na revisão congelada. |
| Reviewer | Revisa riscos e regressões de forma independente na mesma revisão. |

Os pareceres só são independentes quando o verificador não usa o modelo de quem produziu o trabalho. Por padrão, o Developer usa Codex, o QA usa Gemini e o Reviewer e o Product Designer usam Claude. **Equipe → Diagnóstico → Independência dos pareceres** e a prévia de cada entrega avisam quando QA, Reviewer ou Product Designer compartilham o provedor do Developer, quando o Reviewer compartilha o do Planner ou quando QA e Reviewer usam o mesmo modelo.

As [referências de configuração](../config.json) incluem sugestões de modelo e esforço, que dependem do ambiente e da conta. Em **Perfis e acessos**, ajuste instruções, modelos, skills, ferramentas e permissões. Crie um perfil do zero, por modelo ou por cópia. A cópia começa desativada e sem concessões. [Editor, histórico e Biblioteca](perfis.md)

## Excluir uma equipe

Em **Equipe → (equipe)**, toque no ícone de lixeira ao lado de **Nova equipe** e digite o nome da equipe para confirmar. O Legion recusa a exclusão enquanto houver entregas em andamento ou sessões reservadas: conclua ou cancele antes. A equipe sai das listas, o bot fica livre para outra equipe e as memórias da equipe são apagadas. O histórico de entregas e publicações continua no banco local, e os arquivos de identidade do bot ficam como estão até uma nova ativação. Se a equipe era a padrão, o painel volta a usar o workspace ativo.

## Migração de cadastros anteriores

Em **Equipe → Migração**, selecione os cadastros locais de origem por papel ou comece de uma seleção legada salva. Compare o conteúdo de SOUL.md, o modelo e as skills que mudarão. Confirme a importação da prévia atual. O Legion verifica o vínculo e recusa a aplicação se a origem mudou. A migração grava os perfis no domínio. Os cadastros anteriores continuam no Orca.

Para uma consulta de integração, associe o MCP ao perfil e confira a [política local](politica-mcp.md). O catálogo indica disponibilidade. **Operacional** exige uma consulta de prova configurada para aquele escopo.
