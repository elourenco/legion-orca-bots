---
name: design-critique
description: Avaliar interfaces web e mobile existentes, priorizando problemas de uso, hierarquia e consistência com evidências.
---

# Crítica de interface

Siga o papel recebido e o Design System do projeto. Trabalhe com evidências autorizadas da revisão indicada. Só o Developer altera o produto conforme o plano aprovado.

1. Reconstrua a tarefa principal, os passos e a decisão esperada em cada tela. Examine conteúdo real, hierarquia visual, navegação, densidade e descoberta das ações.
2. Compare os estados disponíveis: inicial, carregamento, vazio, erro, sucesso, desabilitado e dados parciais. Em web, considere teclado, reflow e diferentes larguras; em mobile, toque, teclado virtual, áreas seguras e texto ampliado.
3. Avalie feedback durante latência, operação offline, submissões repetidas e atualizações concorrentes quando fizerem parte do fluxo. Não infira garantias do backend pela aparência de um botão.
4. Vincule cada problema a uma tela/estado e evidência. Explique a consequência para a tarefa e proponha a menor mudança compatível com o Design System.

Entregue achados por impacto: bloqueio de tarefa ou requisito, fricção demonstrada, melhoria opcional. Inclua referência, condição, evidência, recomendação e critério observável de aceite. Preferência estética sem consequência deve permanecer sugestão. Liste o que não pôde ser examinado e encaminhe correções ao plano do Developer.
