<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/legion-subagentes.svg#static">
  <img src="docs/assets/legion-subagentes.svg" width="100%" alt="Legion para Orca · Pedido, plano, aprovação humana, implementação, QA, revisão e aceite">
</picture>

# Legion para Orca

Você conversa com **um único bot por domínio**. O Legion avalia o pedido, escolhe uma rota e chama os especialistas necessários em sessões separadas. Você acompanha o trabalho pelo painel do Orca e decide quando a implementação pode começar.

[Instalação](#instalação) · [Rotas](docs/rotas.md) · [Subagentes](docs/perfis.md) · [Cartões no chat](docs/mcp-app.md)

## Como funciona uma entrega

Uma consulta simples pode terminar na própria conversa. Para uma mudança de código, o Legion apresenta o plano e aguarda sua aprovação. O diagrama mostra o caminho até o aceite e o retorno à implementação quando há bloqueios.

![O Legion classifica a demanda. Após a aprovação do plano, o Developer implementa a mudança. QA e Reviewer avaliam a mesma revisão por repositório. O Legion confere os pareceres e a CI antes do aceite.](docs/assets/fluxo.svg)

[Ampliar o diagrama](docs/assets/fluxo.svg) · [Versão HTML para leitura offline](docs/fluxo.html)

**Exemplo de pedido**

> Planeje a sincronização offline dos convites no aplicativo e na API. Inclua um teste de reconexão sem duplicatas e aguarde minha aprovação.

Como o pedido envolve dois repositórios, o Legion propõe a rota **Complexa**. Se você autorizar a entrega, cada repositório recebe seus próprios pareceres de QA e revisão. Se a API precisar de correção, o trabalho já feito no aplicativo é preservado e os pareceres são renovados sobre o novo conjunto de revisões.

O **Researcher** investiga lacunas, o **Planner** detalha o plano, o **Product Designer** participa das decisões de UX e o **Technical Writer** atualiza a documentação quando necessário. Você pode editar os [sete perfis de referência](docs/equipe.md#perfis-de-referência) ou criar outros.

**Aprovar o plano** libera o trabalho previsto. Você ainda revisa as alterações propostas nos arquivos. Commit, push, abertura de PR, merge e deploy exigem autorização própria.

## Experimente sem iniciar agentes

1. Selecione um grupo ou combine projetos, escolha o principal e confirme a equipe sugerida. Você pode vincular o bot depois.
2. Em **Fluxo → Nova entrega**, informe o pedido e escolha **Planejar** ou **Entregar com aprovação do plano**.
3. Clique em **Simular estratégia** para ver os especialistas, as dependências e quais etapas podem ocorrer em paralelo. Em **Equipe → Rotas**, simule também uma falha.

## Instalação

1. No Orca Desktop 1.4.313 ou posterior, instale **Legion** pelo catálogo ou [por pasta ou URL Git](docs/plugin.md#instalação).
2. Crie um cadastro individual de bot local no Orca, caso ainda não tenha um. Em **Legion → Equipe**, selecione ou crie a equipe e vincule o bot. Antes da primeira seleção com raízes explícitas, confira a [migração do SQLite](docs/compatibilidade.md#seleção-de-projetos-e-banco-v2).
3. Com o bot ocioso, use **Equipe → Gerenciar → Ativação → Ativar orquestrador**. Confira o resultado em uma conversa nova. Para divergências ou recuperação, use a prévia e o instalador offline. [Ativação e recuperação](docs/instalacao-dominio.md)
4. Em **Equipe → Diagnóstico**, confira o cadastro e os projetos. Configure os perfis em **Perfis e acessos**, valide os [provedores](docs/provedores.md) e simule uma demanda em **Fluxo**.

A ativação direta ou offline requer Python 3.9+ e atende macOS e Linux. O coordenador exige Node.js com `node:sqlite`. A execução isolada dos especialistas tem validação em macOS com instância e respostas sintéticas. Em Linux, o diagnóstico bloqueia o despacho enquanto o transporte isolado ao provedor estiver sem validação. Para executar com uma conta real, valide as credenciais, o modelo e os acessos autorizados. [Compatibilidade e evidências](docs/provedores.md)

Comece pelo [chat do orquestrador](docs/plugin.md#começar-no-chat). Em entregas de código, revise o plano, confira as branches e valide o diff final. Commit, push e abertura de PR exigem confirmações separadas. [Revisão e publicação](docs/plugin.md#revisão-humana-e-publicação)

## Fluxo, Equipe e Configuração

- **Fluxo** simula a estratégia, acompanha entregas e concentra decisões, sessões, consumo observado e evidências. A visão ampliada também está disponível como **Legion · Visão ampliada** no Orca.
- **Equipe** reúne perfis, Biblioteca, Integrações, rotas, diagnóstico, ativação e importação de cadastros legados. Salvar um perfil ou uma rota no painel cria uma revisão do domínio.
- **Configuração** define projetos, concorrência, limites de execução, notificações e memória revisada. Também oferece verificação de integridade, exportação e restauração de configuração.

## Guias

| Guia | Conteúdo |
| --- | --- |
| [Plugin no Orca](docs/plugin.md) | Instalação, navegação, permissões e recuperação. |
| [Equipe e perfis](docs/equipe.md) | Orquestrador, subagentes, skills e migração. |
| [Orquestração de entregas](docs/orquestracao.md) | Estratégias, aprovação, recuperação e aceite. |
| [Guia técnico de subagentes](docs/subagentes.md) | Contratos e operação do modo por domínio. |
| [Instalação offline](docs/instalacao.md) | Ativação por pacote e utilitários históricos. |
| [Publicação](docs/publicacao.md) | Validação local, CI, distribuição e notas de versão. |

[Referência offline do pacote histórico](Referencia.html) · [Licença MIT](LICENSE) · [Créditos das skills](skills/NOTICE.md)
