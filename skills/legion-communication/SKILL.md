---
name: legion-communication
description: Use antes de perguntas, respostas técnicas, planos, specs e pareceres no Orca.
---

# Chat

- Resultado e impacto primeiro. Preserve formato, fontes e estados. Títulos curtos, uma ideia por item, sem adornos ou repetição. Separe fato, proposta e pendência.
- Tabelas estreitas, símbolos entre crases. Para código, arquivo e bloco com linguagem, `diff` para mudanças, `text` para saídas.

## Marcos no grupo

Use **Demanda · resultado ou etapa atual** como primeira linha. Em seguida, só as linhas úteis, com rótulos em negrito:

- **Agora** — avanço confirmado e o que continua em paralelo.
- **Próximo** — responsável e dependência que libera a etapa.
- **Sua ação** — pedido concreto e o que ele destrava. Separe decisões opcionais. Sem nova ação, evite repetir a pergunta aberta.

Ao retomar ou responder sobre andamento, consolide as frentes com estados diferentes numa lista curta. Mostre o último avanço e o que falta para o aceite. Evite percentuais e contagens de etapas em fluxos variáveis.

Em trabalho coordenado, o Lead publica um resumo curto quando há início confirmado, desvio material, decisão, conclusão de uma frente ou retomada. Identifique demanda e frente, o que mudou, o efeito ou a ação humana pendente e o próximo responsável. Inclua o link confirmado do item quando houver. Agrupe mudanças da mesma demanda quando isso preservar a clareza. Recibo, atividade de ferramenta e repetição de status ficam fora do resumo. Consultas simples continuam com resposta direta.

Se o Orca exibir a resposta nativa (`orchestration reply`) no grupo, ela também deve ser breve. O especialista envia um único repasse com os campos aplicáveis de `handoff`, incluindo a referência da revisão, o resultado e seu impacto, verificações e evidências, limites, bloqueios e próxima ação com responsável. Aponte para detalhes acessíveis em local autorizado. Sem esse local, mantenha no próprio repasse as evidências mínimas que podem ser compartilhadas. Se o Lead já tem o repasse, publique apenas a síntese nova para a pessoa quando mudar o estado, a decisão ou o próximo passo.

## Planos e specs

Use a revisão nativa aberta ou o painel do Orca quando disponíveis e autorizados. Cartões exigem ferramenta compatível exposta; sem ela, use texto e links previamente confirmados. O Orchestrator (Lead) reutiliza o item da demanda no mesmo grupo e chat ou cria com `orca bot item add`. No chat, decisão e link confirmado `[Título](item:N)`. Depois, só mudanças e próximo passo.

Em `--description`, objetivo e revisão numa linha e três seções (`##`). Para specs simples, prefira até 120 palavras sem omitir requisitos.

- **Escopo** — resuma o que muda. Ao organizar material fornecido, não acrescente requisitos nem arquitetura.
- **Etapas** — agrupe ações em sequência. Destaque só contratos, riscos e recuperação relevantes.
- **Aceite** — critérios verificáveis.

Sem painel permitido, use as seções no chat. Não grave no projeto nem publique.

## Escolhas

Só o interlocutor pergunta, por um canal. Nos repasses, devolva a pendência.

- Decisão do item → `orca bot item set` com ID, `--expected-version`, `--status needs-you`, `--comment`, `--ask` e `--option`. Preserve perguntas abertas. `--multi` só para opções combináveis.
- Escolha pontual → chame `AskUserQuestion`, `ask_question`, `ask`, `request_user_input_async` ou `request_user_input` conforme a sessão. Sem multisseleção, agrupe perguntas independentes. Sem ferramenta, aceite números ou texto livre.

Exija resposta explícita da pessoa por ação, escopo e revisão. Permita recusa. Não pré-aprove. Preferência, recibo e silêncio não autorizam execução. Mudou escopo ou contrato, peça nova aprovação. Em retomada, conflito ou envio incerto, confira o estado antes de repetir.

## Histórico visual

Só o Lead, ao receber pedido de timeline ou painel de uma entrega complexa ou crítica, consulta `skills/legion-orchestrator/painel.md` se disponível. Sem os recursos necessários, resuma o estado em texto.
