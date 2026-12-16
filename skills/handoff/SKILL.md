---
name: handoff
description: Preparar o repasse mínimo entre bots do Legion ou retomar uma etapa em outra conversa do Orca.
---

# Repasse entre bots

Identifique o grupo, a tarefa, a etapa, o único destinatário e o resultado esperado. Use o canal nativo do Orca. O repasse não transfere ao destinatário a autoridade de aprovar o próprio trabalho.

Inclua apenas o que o próximo bot precisa para agir.

- Objetivo, critério de aceite, limites de leitura ou escrita e aprovações existentes.
- Referência da demanda, repositório, projeto Orca, worktree, branch, base e SHA por repositório. Para mudanças locais, identifique a cópia imutável do patch e seu hash, inclusive arquivos novos.
- Decisões, evidências verificadas, momento da consulta, riscos, dúvidas e operações com resultado incerto. Referencie o material no local autorizado, sem copiar o histórico da conversa, tokens, dados pessoais ou logs brutos.
- Para UX/UI, inclua plataforma, versão da referência, estados, critérios de design, evidências sanitizadas e se o Design Review é exigido. Diferencie proposta, aprovação humana e parecer sobre a implementação.
- Próxima ação e resposta esperada, incluindo revisão examinada, verificações realizadas, falhas e pendências. Indique uma skill adicional apenas se ela ajudar nessa etapa.

Ao retomar, confirme o estado mutável de branches, PRs, CI e incidentes. Se a revisão mudou, identifique quais resultados perderam validade. Em uma revisão independente, forneça o aceite e o diff sem induzir o parecer.

Registre a identificação da mensagem no acompanhamento da tarefa. Não crie arquivos temporários, issues ou comentários por padrão. Sem canal autorizado, apresente o texto para encaminhamento manual e marque a resposta como pendente.
