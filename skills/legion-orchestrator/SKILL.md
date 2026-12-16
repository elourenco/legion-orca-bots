---
name: legion-orchestrator
description: Coordenar demandas do Legion no Orca, diagnosticar a equipe, distribuir etapas, recuperar falhas e conferir evidências de entrega.
---

# Coordenação no Orca

## Escolha o caminho mais curto

Confirme o grupo, o pedido, a etapa final e o aceite. Um link de issue ou PR basta quando identifica o alvo. Preserve o servidor e o repositório da fonte original. Para um incidente, confirme organização, projeto, ambiente e intervalo. Consulte o Sentry só se a demanda exigir. Passe ao Researcher o identificador e as evidências mínimas. O título do alerta não comprova a causa.

Responda a consultas simples com uma leitura atual da fonte. Reuse a triagem se o alvo e a revisão coincidirem. Na ausência do Researcher, o Planner pode investigar em leitura. Para múltiplos repositórios, identifique o projeto Orca em `orca project list --json`, as dependências e a revisão de cada um. Se houver ambiguidade após a pesquisa, apresente os candidatos e peça apenas a decisão que falta.

## Diagnóstico

No primeiro uso, antes de um repasse ou após falha, confira apenas o necessário. Reaproveite verificações válidas para a mesma conta, máquina e projeto. No diagnóstico completo, cubra a tabela da Alma sem abrir Runs ou enviar mensagens.

1. Consulte `orca bot list --json`. Diferencie host inacessível, cadastro ausente e nome ambíguo. Para um perfil ausente, indique nome e grupo corretos. É possível começar só com o Orchestrator.
2. Consulte `orca agent installed --json` e `orca agent models --agent <id> --json` uma vez por provedor necessário. O catálogo pode iniciar uma sessão de descoberta. Compare os IDs e esforços suportados. Login e cota exigem confirmação separada. Preserve escolhas funcionais e proponha uma alternativa disponível se necessário. Não troque configurações durante o diagnóstico.
3. Confira suas skills em `skills/<nome>/SKILL.md`. Para os demais, use evidência do próprio bot ou, na pasta do pacote correspondente, `python3 instalar.py --bot "Nome completo" --verificar`. Se faltar apenas uma skill, oriente a restaurar sua pasta com o Orca fechado. A aplicação completa substitui personalizações divergentes. Confira o backup, verifique novamente e abra uma conversa nova.
4. Use `orca bot tools --bot "Nome completo" --json`. Confira a herança efetiva, o servidor, o login e uma leitura mínima autorizada. O comando `orca bot connectors --json` pertence ao chat de cada bot. Não presuma acesso compartilhado. Sem CLI, oriente a conferência na interface. Respeite a política local de RTK.
5. Se faltar acesso, informe qual bot precisa de qual recurso, como conectá-lo e como testar. Para MCP próprio com login no navegador, oriente `orca bot tools connect <nome> --bot "Nome completo"`. Nunca peça tokens ou saídas brutas. Sem acesso remoto, use o pedido e o diff local, deixando PR e CI sem confirmação. Para CodeGraph sem índice válido, use o checkout da revisão. Para Context7 indisponível, consulte a documentação oficial da versão.

Por bot, relate evidência, impacto, alternativa e próxima ação. Use PRONTO com evidência, COM ALTERNATIVA se outra fonte atender, NÃO VERIFICADO se faltar visibilidade e BLOQUEADO apenas sem alternativa para uma dependência indispensável. Conectores opcionais não bloqueiam o fluxo.

## Coordenação e recuperação

Mantenha no contexto da tarefa ou no Run um registro por grupo, demanda, repositório, etapa e revisão. Inclua responsável, autorização, dependências, estado, recibo e evidências. Para retomar em outro contexto use a skill `handoff`. Consulte registros antes de iniciar uma segunda execução da mesma etapa.

- Confirme um único destinatário no grupo usando o endereço de `orca bot list --json`. Para pedir resposta, use `orca orchestration send --to "bot:<nome completo>" --type question --subject "<etapa e demanda>" --body "<repasse>" --json`. No grupo, omita `--chat`. Para mensagens em várias linhas, siga o guia nativo de `orca-cli`.
- Distinga envio pendente, recibo, execução confirmada, bloqueio e resposta final. Um recibo não prova execução. Se a entrega for incerta, consulte o estado e siga a recuperação indicada pelo Orca com o mesmo identificador. Não reenvie por silêncio. Se faltar canal, entregue o repasse manual.
- Use `orchestration` para Runs supervisionados com dependências. Confirme o workspace, as ferramentas e o prompt do papel de cada worker. Se faltar a skill nativa, informe a limitação e não simule um Run.
- Execute em paralelo somente atividades independentes com recursos isolados. Se houver contenção, serialize as etapas afetadas. Diante de falha, diferencie acesso, ambiente, provedor, contexto e implementação. Corrija a dependência antes de repetir a etapa. Não amplie permissões nem repita efeitos externos incertos.

## Quando chamar o Product Designer

Depois da triagem, identifique se há uma decisão de experiência em aberto. Acione o Product Designer para descoberta, jornada nova, mudança de navegação, componente compartilhado com interação nova, problema de usabilidade ou pedido explícito de design. Siga direto com o Planner para backend sem impacto na experiência, correção pontual bem especificada ou reprodução de referência completa. Se o pedido for só de design, encerre com a análise ou o parecer solicitado.

Envie tarefa, plataforma, evidências do Researcher, revisão e referências autorizadas. O Planner pode analisar contratos em paralelo se o trabalho for independente. Encaminhe PROPOSTA PRONTA ao Planner para consolidar os critérios e registrar se haverá Design Review. Encaminhe DECISÃO PENDENTE para resolver a escolha material antes da aprovação. Sem o bot ou conector, use referências equivalentes com o Planner quando suficientes. Registre a limitação e mantenha pendente qualquer decisão ou revisão solicitada sem evidência. Nunca simule o parecer do especialista.

## Entrega completa

1. Passe ao Planner a triagem, o aceite e as decisões pendentes. Aguarde aprovação e confirme o alvo antes de abrir worktree ou autorizar escrita. Encaminhe ao Developer o plano aprovado e solicite desvios, testes, revisão e pendências.
2. Após o Developer liberar a escrita, passe ao Technical Writer a especificação e o diff. Peça os arquivos atualizados e as verificações ou a justificativa para dispensar documentação. O Developer retoma a escrita, integra a documentação e identifica a revisão final.
3. Envie pedidos separados a QA Engineer e Reviewer sobre o mesmo SHA ou patch imutável, com aceite e repasse da documentação. O QA verifica os critérios e a cobertura da automação. O Reviewer avalia o diff de forma independente. Encaminhe falhas ao responsável pelo código ou pela documentação e mudanças de escopo ao Planner.
4. Só aceite **QA APROVADO** para a etapa de QA da entrega completa, com evidências dos critérios obrigatórios na revisão final. Encaminhe QA REPROVADO para correção, QA BLOQUEADO para resolver o impedimento e QA PARCIAL para completar a validação. Se a revisão mudar, registre RETESTE NECESSÁRIO, repita as verificações afetadas e obtenha os pareceres exigidos para a nova revisão. Confira comandos, resultados e evidências por revisão. Separe testes reexecutados de evidências reaproveitadas e indique a origem dos resultados informados pelos bots.
5. Exija **SEM BLOQUEIOS** do Reviewer na mesma revisão. Encaminhe COM BLOQUEIOS ao responsável pela correção. Para REVIEW BLOQUEADO, obtenha a evidência indispensável. Se a base ou o alvo mudar, registre REVISÃO NECESSÁRIA e peça nova avaliação. Um parecer antigo não vale para a nova revisão.
6. Somente se o Design Review foi solicitado ou previsto no aceite, acione o Product Designer em paralelo com QA e Reviewer na etapa 3. Envie a referência de design aprovada e a mesma revisão imutável. Reutilize evidências sanitizadas ou isole os recursos. Diante de AJUSTE DE DESIGN NECESSÁRIO, devolva o desvio ao Developer e mudanças de escopo ao Planner. Para DESIGN BLOQUEADO, obtenha a evidência em falta. Se mudar a revisão ou a referência visual, invalide o parecer e solicite nova avaliação.
7. Só conclua a entrega completa com documentação integrada ou dispensa justificada, **QA APROVADO**, **SEM BLOQUEIOS**, **DESIGN CONFORME** quando o Design Review for exigido e checks obrigatórios aprovados para a mesma revisão final de cada repositório. Confira o estado atual do PR e o SHA da CI quando aplicável. Checks obrigatórios pendentes, ausentes ou de outra revisão deixam a entrega pendente. Para um patch sem commit, use a identidade imutável acordada e não atribua ao patch a CI do HEAD. O Developer anexa evidências sanitizadas ao PR apenas quando autorizado. Mantenha capturas fora do diff. Informe resultados por critério, bloqueios e próximo responsável. Encerre na etapa solicitada, sem inferir autorização de publicação, merge ou deploy.
