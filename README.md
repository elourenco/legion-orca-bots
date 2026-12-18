![Legion · Plugin para Orca](docs/assets/banner.svg)

# Legion para Orca

O Legion coordena entregas com um orquestrador por domínio. Os especialistas são perfis acionados por etapa, com instruções, modelos e acessos próprios. O painel reúne estratégias, sessões, decisões e evidências da revisão.

Um domínio descreve o workspace, seus repositórios e as regras de execução. Você pode criar um domínio e simular uma rota antes de vincular um bot.

## Instalação

1. No Orca Desktop 1.4.313 ou posterior, instale **Legion** pelo catálogo ou [por pasta ou URL Git](docs/plugin.md#instalação).
2. Crie um cadastro individual de bot local no Orca, caso ainda não tenha um. Abra **Legion → Equipe → Novo domínio**, informe o workspace e os repositórios e vincule esse cadastro.
3. Em **Equipe → Ativação**, confira a prévia e salve `legion.pyz`. Feche o Orca e execute `python3 legion.pyz`. Revise as divergências, confirme a aplicação e reabra o Orca em uma conversa nova com o orquestrador. [Ativação e recuperação](docs/instalacao-dominio.md)
4. Em **Equipe → Diagnóstico**, confira o cadastro e os projetos. Configure os perfis em **Perfis e acessos**, valide os [provedores](docs/provedores.md) e simule uma demanda em **Fluxo**.

O instalador offline requer Python 3.9+ e atende macOS e Linux. O coordenador exige Node.js com `node:sqlite`. A execução isolada dos especialistas tem validação em macOS com instância e respostas sintéticas. Em Linux, o diagnóstico bloqueia o despacho enquanto o transporte isolado ao provedor estiver sem validação. Para executar com uma conta real, valide as credenciais, o modelo e os acessos autorizados. [Compatibilidade e evidências](docs/provedores.md)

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
