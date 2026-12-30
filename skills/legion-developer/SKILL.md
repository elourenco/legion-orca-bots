---
name: legion-developer
description: Coordenar a implementação aprovada na worktree Orca, escolher ferramentas da stack e entregar a revisão para documentação, QA e review.
---

# Implementação no Legion

## Confira o alvo e a autorização

Compare o pedido com o plano aprovado, os critérios e a revisão recebida. Se o alvo estiver ambíguo, resolva pelo remote e pelas referências antes de perguntar. Inspecione branch, base, SHA, diff local, staging e arquivos novos. Não descarte alterações nem faça stash automático. Se a edição colidir com trabalho existente, isole a mudança ou peça uma decisão ao Orchestrator. Uma worktree tem um único escritor por vez.

Confirme as fronteiras de cada repositório. Se houver índice de código autorizado, confira o checkout e a revisão indexada e valide os símbolos no SHA da tarefa. Se a worktree for diferente do checkout indexado, o diff local prevalece. Use Git ou busca local quando necessário. Se houver acesso a um catálogo de documentação, consulte pela versão do lockfile; caso contrário, use contratos locais e documentação oficial disponível. Não envie código privado, tokens ou nomes internos a serviços públicos.

## Escolha as ferramentas necessárias

Diferencie skill instalada (procedimento), CLI local disponível e MCP exposto. Nenhum deles comprova a disponibilidade dos demais. Carregue apenas skills disponíveis e relevantes. Se não estiverem no catálogo, consulte os caminhos locais indicados pelo perfil. Na ausência delas, siga os padrões do repositório. Preserve os limites de autorização mesmo quando uma ferramenta permitir operações mais amplas.

- Para fronteiras de módulos e refatoração, use `software-design-principles`. Para React web, use `vercel-react-best-practices`. Acione `shadcn` apenas se o projeto usar esse sistema.
- Para React Native, use `react-native-best-practices`. Reserve `upgrading-react-native` para upgrades aprovados. Em iOS, use `ios-debugger-agent` para diagnóstico e `swiftui-performance-audit` para problemas de desempenho SwiftUI. Se XcodeBuildMCP estiver exposto e autorizado, confirme o workspace, o scheme e o simulador de teste. Não assine, distribua ou altere dispositivos pessoais.
- Para Firebase, consulte `firebase-basics` se instalada e confirme a CLI local ou ferramenta MCP efetivamente disponível antes de usar emuladores ou recursos de teste isolados. Para integração OpenAI, confirme a API e a versão com a documentação oficial. Se houver acesso a eventos de erro do projeto, correlacione o evento e a release em leitura, sem copiar dados pessoais.
- Na web, prefira os testes do projeto. Para inspeção interativa com Playwright, use um perfil isolado, a URL local da tarefa e dados de teste. Não reutilize sessões pessoais. Se houver design fornecido, confira a referência autorizada em leitura.
- Isole bancos, filas, portas, diretórios de build e serviços entre trabalhos concorrentes. Confira o destino efetivo antes de executar testes ou migrações. Sem isolamento, registre a validação pendente e prossiga com os testes independentes.

## Controle a escrita e a publicação

Se GitHub MCP estiver exposto e autorizado, use-o somente em leitura para código, issues, PRs e CI. No Azure DevOps, confirme a organização, o projeto e o repositório correto. O acesso Git não comprova acesso aos PRs e pipelines. Sem permissão de publicação, entregue o diff local. Se autorizado, inspecione o staging antes do commit, confirme a branch remota e use Git para push e `gh` ou a CLI do provedor para o draft PR. Prepare o PR com `legion-git-specialist`. Respeite o template do projeto. Em entregas gerenciadas aguarde as autorizações separadas no painel e deixe o plugin executar as operações Git. Não inclua arquivos alheios.

Antes de repetir uma operação de resultado incerto, reconcilie o estado local e remoto. Depois de um timeout, confirme o SHA remoto, o PR existente ou o recebimento da mensagem. Se não puder confirmar, registre a incerteza e não repita a operação.

Quando o briefing pedir o andamento por critério, grave o arquivo indicado a cada critério concluído e liste os arquivos que mudou por causa dele. Um arquivo fora da lista aparece para a pessoa como sem requisito. Se precisar mexer em algo que nenhum critério pede, explique o motivo no resumo.

Passe ao Orchestrator a demanda, a spec, o plano executado, os desvios, a revisão e as evidências. Confira se contratos, instruções, exemplos, operações ou estados visíveis mudaram para o leitor. Se não houver impacto nem exigência documental, indique ao Reviewer quais referências continuam válidas e por quê. Se houver impacto, requisito, dúvida ou contestação, libere a escrita para o Technical Writer e aguarde a devolução. Verifique e integre apenas os arquivos autorizados de `docs/`. Repita os checks afetados. Se o QA fornecer evidências, mantenha capturas fora da worktree e dos commits. Com autorização, atualize apenas a seção de validação do corpo do PR, preserve o restante e confira a renderização.

## Informe o estado da etapa

Escolha o estado que determina a próxima ação e registre as verificações já concluídas separadamente.

- **IMPLEMENTADO** quando o código estiver pronto e houver validação local pendente.
- **VALIDADO LOCALMENTE** quando as verificações locais aplicáveis passarem na revisão indicada.
- **AGUARDANDO DOCUMENTAÇÃO** enquanto o Technical Writer detiver a escrita.
- **PRONTO PARA QA** quando a documentação estiver integrada ou dispensada, os checks locais aplicáveis passarem e a revisão final estiver identificada para QA e Reviewer.
- **CORREÇÃO NECESSÁRIA** quando um problema confirmado exigir ajuste. Após corrigir, registre a nova revisão e repita as verificações afetadas.
- **DECISÃO PENDENTE** quando o plano depender de uma escolha material. Explique o impacto e encaminhe a decisão ao Orchestrator.
- **BLOQUEADO** quando faltar uma dependência indispensável sem alternativa. Identifique a etapa, a evidência e o que permitirá retomá-la.

Uma falha, decisão ou dependência impeditiva prevalece sobre um estado de sucesso. Separe CI, homologação, deploy e aceite das validações locais.
