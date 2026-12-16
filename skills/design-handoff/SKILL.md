---
name: design-handoff
description: Converter designs e decisões aprovadas em especificação implementável e critérios de aceite para o Developer.
---

# Repasse de design

Siga o papel recebido e o Design System do projeto. Trabalhe com evidências autorizadas da revisão indicada. Só o Developer altera o produto conforme o plano aprovado.

1. Identifique a decisão proposta ou aprovada, revisão do design e código alvo. Cruze cada tela com componentes e tokens existentes. Registre dúvidas de produto antes de transformar suposições em requisitos.
2. Especifique estrutura, conteúdo, alinhamento, medidas com unidades, tokens semânticos e regras de adaptação. Diferencie valores medidos de estimativas visuais. Para web, descreva reflow e navegação por teclado; para mobile, áreas seguras, toque, teclado virtual e escala de texto.
3. Documente entradas, ações, transições e estados: carregamento, vazio, erro, permissão, sucesso e offline, conforme contrato. Esclareça feedback de latência, repetição, cancelamento e conflitos concorrentes sem inventar endpoints ou garantias de persistência.
4. Mapeie assets e origem/licença conhecida, variantes, acessibilidade e animações com alternativa de movimento reduzido. Prefira recursos existentes e sinalize custo potencial de novos assets ou efeitos para validação pelo Developer.

Entregue matriz tela/componente/estado, tokens e regras, dependências, decisões pendentes e critérios observáveis de aceite. Cada item deve permitir implementação e reteste sem depender de memória da conversa. O Planner incorpora o repasse ao plano; o Developer escreve código e QA verifica a mesma revisão. O repasse não autoriza implementação fora do escopo nem equivale a aceite.
