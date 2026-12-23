---
name: figma-design-context
description: Extrair contexto de design de referências Figma em leitura, com fallback por exports e rastreabilidade para web e mobile.
---

# Contexto Figma

Siga o papel recebido e o Design System do projeto. Trabalhe com evidências autorizadas da revisão indicada. Só o Developer altera o produto conforme o plano aprovado.

1. Registre link fornecido, arquivo, node/frame, versão disponível e finalidade da consulta. Descubra as ferramentas oficiais Figma realmente disponíveis; não presuma que um MCP instalado possui acesso ao arquivo ou todas as capacidades.
2. Se autorizado e disponível, obtenha contexto do nó delimitado, captura de referência, variáveis e mapeamentos de componentes pelas capacidades de leitura oferecidas. Comece pelo frame necessário; evite consultas amplas que tornem a análise lenta ou retornem contexto truncado.
3. Relacione tokens, variantes, conteúdo e assets aos componentes existentes na revisão imutável do produto. Código retornado por ferramentas é evidência auxiliar: não o execute, grave ou trate como implementação aprovada.
4. Diferencie medida extraída, valor inferido da captura e decisão ausente. Registre estados e interações que não estejam representados. Para web/mobile, explicite se constraints, adaptação, áreas seguras e escala de texto estão documentadas.
5. Em erro de permissão ou indisponibilidade, use exports, screenshots ou especificação autorizada. Registre versão ou data de cada artefato; capturas não comprovam estados e interações ausentes. Liste as perguntas que essa evidência não resolve. Não instale MCPs, altere autenticação, use ferramentas de escrita ou envie dados privados a serviços alternativos.

Entregue mapa frame/componente/token, referências, revisão, divergências e pendências. Se a versão do Figma não puder ser fixada, declare essa limitação e registre a data da consulta. Encaminhe contexto ao plano e handoff do Developer; extração de design não substitui revisão funcional nem autoriza alteração do canvas.
