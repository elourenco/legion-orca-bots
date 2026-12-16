---
name: accessibility-review
description: Revisar evidências de acessibilidade em designs e interfaces web e mobile, com critérios verificáveis e limites explícitos.
---

# Revisão de acessibilidade

Siga o papel recebido e o Design System do projeto. Trabalhe com evidências autorizadas da revisão indicada. Só o Developer altera o produto conforme o plano aprovado.

1. Confirme plataformas, tecnologias assistivas, escopo e padrão de conformidade exigido. Consulte a versão oficial do padrão quando precisar fundamentar um critério; não atribua conformidade global a uma amostra.
2. No design, examine contraste com valores conhecidos, distinção além de cor, tipografia ampliada, ordem de leitura, alvo de toque, foco, alternativas textuais e movimento reduzido. Sem valores de cor confiáveis, marque contraste como pendente.
3. No código ou evidência de execução autorizada, verifique nomes, papéis, estados, semântica, labels e erros. Para web, cubra teclado, foco de modais, reflow e anúncios dinâmicos. Para mobile, cubra VoiceOver/TalkBack, ordem de navegação, escala de texto, gestos alternativos e áreas seguras.
4. Examine anúncios durante carregamento, falhas, sincronização e atualizações frequentes; evite recomendações que inundem leitores de tela ou roubem foco. Separe inspeção estática de teste assistivo realmente executado.

Entregue achado com referência e revisão, barreira, usuário afetado, critério aplicável, evidência, correção proposta e roteiro de reteste. Distingua falha confirmada, risco e teste pendente. Ferramentas automáticas complementam a avaliação e não certificam conformidade. Encaminhe implementação ao Developer e reteste ao QA.
