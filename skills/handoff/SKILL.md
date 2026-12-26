---
name: handoff
description: Preparar o repasse mínimo entre bots do Legion ou retomar uma etapa em outra conversa do Orca.
---

# Repasse entre bots

Identifique a data e a hora do repasse com fuso, o grupo, a tarefa, a etapa, o único destinatário e o resultado esperado. Use o canal nativo do Orca. O repasse não transfere ao destinatário a autoridade de aprovar o próprio trabalho.

Indique o nível, o motivo e se a etapa é preparação ou avaliação final. Em retomadas, envie só mudanças e referências acessíveis, preservando os campos obrigatórios. Se o destinatário não tiver o contexto, inclua o mínimo para executar de forma independente.

- Objetivo, critério de aceite, limites de leitura ou escrita e aprovações existentes.
- Referência da demanda, repositório, projeto Orca, base e SHA por repositório. Informe worktree e branch quando existirem. Para mudanças locais, identifique a cópia imutável do patch e seu hash, inclusive arquivos novos.
- Decisões, evidências verificadas, momento da consulta, riscos, dúvidas e operações com resultado incerto. Referencie o material no local autorizado, sem copiar o histórico da conversa, tokens, dados pessoais ou logs brutos.
- Para UX/UI, inclua plataforma, versão da referência, estados, critérios de design, evidências sanitizadas e se o Design Review é exigido. Diferencie proposta, aprovação humana e parecer sobre a implementação.
- Próxima ação e resposta esperada, incluindo revisão examinada, verificações realizadas, falhas e pendências. Indique uma skill adicional apenas se ela ajudar nessa etapa.

No retorno, comece pelo resultado ou bloqueio e pelo impacto. Inclua demanda, frente, preparação ou parecer, alvo examinado, verificações, evidências, limitações e próximo responsável. Use esse formato também quando o Orca mostrar `orchestration reply` no grupo. Referencie os detalhes em local autorizado e acessível ao destinatário. Se não houver esse local, o repasse carrega as evidências mínimas permitidas e explicita o que ficou indisponível. Envie a resposta uma vez pelo canal nativo.

Ao retomar, confira branches, PRs, CI e incidentes somente nas fontes expostas e autorizadas. Sem acesso remoto, use histórico e diff local ou evidências fornecidas, mantendo os estados remotos sem confirmação. A capacidade do remetente não comprova acesso do destinatário. Se o alvo mudou, indique o delta, as novas referências e quais evidências ou pareceres perderam validade. Na preparação, declare o que foi preparado e a base usada. Para parecer independente, entregue o aceite e o diff imutável por repositório, sem induzir o parecer. O Reviewer permanece em leitura e devolve achados ao responsável pela escrita.

Registre a identificação da mensagem no acompanhamento da tarefa. Não crie arquivos temporários, issues ou comentários por padrão. Sem canal autorizado, apresente o texto para encaminhamento manual e marque a resposta como pendente.
