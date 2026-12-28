## Diagnóstico, consumo medido, segurança e vários projetos

Esta versão cobre o que a equipe confere sozinha, o que ela mede e o que ela de fato impede. Nada muda para uma equipe que não mexer nas opções novas. [Guia completo](../docs/diagnostico.md)

### Diagnóstico com correção

**Equipe → Diagnóstico** confere rotas, permissões, modelos, integrações, Git, Orca, armazenamento, consumo e segurança de uma vez. Cada achado tem severidade, evidência e impacto. Quando existe correção, **Ver o que muda** mostra o antes e o depois, e **Desfazer** restaura a revisão anterior. O orquestrador roda o mesmo diagnóstico pelo chat.

### Integração com o Orca

A base sugerida segue a base do repositório no Orca antes da branch padrão do remoto, e o Legion não escolhe mais uma branch qualquer. A equipe pode deixar o Orca dar o nome às branches e seguir a política de setup do repositório. A tela de branches mostra, antes de criar, de onde veio a base, se o setup roda e onde a equipe decidiu diferente do Orca.

### Consumo real e limites que valem

O Legion lê os registros locais do Claude Code e do Codex e liga cada sessão à tentativa. Entrada, saída e gravação de cache contam para os limites. Há limites por entrega, etapa, perfil e período, com aviso de proximidade. A sessão que passa do limite da etapa é parada. O briefing enxuto entrega skills e arquivos como resumo e caminho.

### Segurança

- O diagnóstico diz o que é aplicado, o que é conferido depois e o que é só instrução para o agente.
- Aprovações, sessões, recusas e passos de publicação ficam numa trilha só de acréscimo, com cada registro preso ao anterior.
- A equipe pode exigir um pedido seu para cada passo: commit, push e PR.
- Os testes do projeto podem rodar sem as variáveis com nome de segredo.
- Demandas e comentários de PR que tentam dar ordens ao agente ficam marcados.

### Vários projetos

A equipe declara qual projeto depende de qual. A escrita de cada projeto espera só os projetos de que ele depende, e devolver o trabalho de um devolve o de quem depende dele. Cada PR diz de quem depende e a ordem de merge. Quem vai escrever ou testar é avisado das portas ocupadas por outros workspaces.

### Modelos e falhas

Cada falha guarda a causa. A equipe pode seguir sozinha com a próxima alternativa autorizada quando o modelo fica indisponível ou sem cota, partir de um modelo mais leve nas rotas simples e reduzir as sessões simultâneas quando o provedor limita o uso. Uma falha repetida com o mesmo agente e modelo vira aviso.

### Indicadores

**Configuração → Indicadores da equipe** soma consumo, tempo, taxa de conclusão, falhas, repetições e espera por aprovação das entregas de 7, 30 ou 90 dias, e compara modelos, rotas e perfis.

### Limites conhecidos

- Rede, lista de comandos e MCPs herdados da configuração local continuam sendo instrução. O Orca não isola o processo do agente.
- O consumo só é medido para o Claude Code e o Codex. Uma sessão sua na mesma worktree durante uma tentativa pode entrar na conta.
- A causa de cota e o texto suspeito são lidos de frases conhecidas e podem errar.
- A medição foi conferida no macOS, com o Orca 1.4.324.

### Como atualizar

Atualize o plugin pelo Orca. As equipes e as entregas em andamento continuam válidas: as opções novas nascem desligadas, menos a redução de sessões sob cota, que só age depois de duas falhas por cota em dez minutos. A trilha de auditoria começa vazia e passa a registrar a partir desta versão. Rode **Equipe → Diagnóstico** uma vez para ver o que a equipe já tem a ajustar.
