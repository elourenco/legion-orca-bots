# Legion no Orca

[Legion](../README.md) · [Equipe](equipe.md) · [Orquestração](orquestracao.md) · [Instalação offline](instalacao.md) · [Publicação](publicacao.md)

## Instalação

Use Orca Desktop 1.4.313 ou posterior com a CLI local disponível. A ativação offline exige Python 3.9+ em macOS ou Linux. O worker e o coordenador usam SQLite local e exigem suporte a `node:sqlite`. Confira a [matriz de provedores](provedores.md) antes do primeiro despacho.

1. Em **Plugins → Buscar plugins**, procure **Legion**, de **elourenco**. Confira a origem e os acessos antes de ativar.
2. Para criar um cadastro, vá a **Espaços de Trabalho → Bots → + → Novo bot**, selecione a máquina local e escolha o agente do orquestrador. Confirme o cadastro no inventário do painel.
3. Abra **Legion → Equipe**, crie o domínio e vincule o bot individual. Depois, siga [a ativação do orquestrador](instalacao-dominio.md).

### Alternativas e atualizações

| Origem | Como instalar ou atualizar |
| --- | --- |
| Catálogo | Use **Plugins** para instalar e **Atualizações** para conferir versões disponíveis. |
| Pasta ou ZIP extraído | Em **Adicionar plugin → De uma pasta**, selecione a pasta que contém `orca-plugin.json`. O ID local é `local.legion`. |
| URL Git | Use **Adicionar plugin → De uma URL Git** e informe `https://github.com/elourenco/legion-orca-bots.git`. Uma instalação fixada por SHA permanece nessa revisão. |

Evite manter duas instalações ativas do Legion. A atualização do plugin tem ciclo próprio. A [ativação offline](instalacao-dominio.md) grava a identidade do orquestrador e aponta para o coordenador daquela instalação. Se o caminho do coordenador mudou, confira a prévia novamente. As edições de perfis e rotas do domínio são feitas pelo painel.

## O que o painel mede

- **Fluxo** mostra fila, decisões, etapas, tentativas, sessões, evidências e exportação de relatórios. A estratégia simulada apresenta a rota escolhida e seu plano de etapas.
- **Equipe** gerencia o vínculo local, os sete especialistas de referência e perfis adicionais, a Biblioteca, o diagnóstico, as integrações, as rotas e a migração.
- **Configuração** controla o domínio padrão, a retomada da visualização, os repositórios, o limite global de sessões e as políticas por domínio. Inclui memória revisada, exportação e revisões recuperáveis.

A barra de status e os comandos **Legion · Abrir fluxo**, **Nova entrega**, **Abrir decisões** e **Consultar estado** partem do contexto local. Use **Legion · Visão ampliada** para abrir a mesma interface em um editor `.legion`. O [cartão no chat](mcp-app.md) é opcional e depende de cadastro e suporte do Orca.

O painel distingue contagem de tokens observada de medida indisponível. Uma tentativa em estado incerto exige reconciliação antes de repetir. Evidências e pareceres precisam corresponder à revisão da entrega.

### Histórico de itens anteriores

Em **Fluxo**, a seção de itens anteriores preserva a consulta de bots e marcos legados. Ela usa a origem registrada no Orca. A [visualização anterior](painel.html) e o [formato dos marcos](../skills/legion-orchestrator/painel.md) servem de referência histórica.

## Preferências do painel

Selecione o domínio padrão e a tela inicial em **Configuração → Geral**. A retomada restaura a visualização. Ela nunca equivale a aprovar ou repetir um despacho. A configuração de atualização automática depende de **Fluxo** visível e da primeira página.

## Configurar ou atualizar os perfis

Use **Equipe → Perfis e acessos** para criar, revisar e publicar perfis no domínio. Use **Salvar rascunho** se quiser deixar a versão em uso ativa. Para trazer instruções ou skills de um cadastro anterior, use **Equipe → Migração**, selecione as origens locais por papel, compare e confirme. [Perfis e migração](equipe.md)

## Acessos e recuperação

O Orca identifica o Legion como **Acesso total** porque o worker é confiável e roda com os privilégios da conta local. O manifesto declara `storage:own` para estado do painel, `workspace:read` para contexto de projetos e workspaces e `notifications:show` para avisos. O worker verifica o cadastro local e usa a CLI do Orca. O estado de domínio e execução fica em `~/.orca/legion/state.sqlite`.

Limites de domínio, perfil e provedor se acumulam. A escrita exige aprovação e conferência da pré-imagem. O runtime atual restringe comandos e rede geral dos especialistas. Uma integração MCP requer política local para o perfil, o checkout e a ferramenta. A política deve refletir a autorização real da credencial. [Provedores](provedores.md) · [Política de MCPs](politica-mcp.md)

A ativação offline protege arquivos por hash, registra o vínculo em `~/.orca/legion-managed.json` e salva um backup em `~/.orca/legion-backup-*`. Preserve personalizações e alterações concorrentes. Se a aplicação for interrompida, mantenha o Orca fechado, siga `mudancas.json` no backup e compare versões antes de restaurar os arquivos e o registro correspondente. Os diretórios de backup e destino precisam estar no mesmo sistema de arquivos. [Recuperação e prévia](instalacao-dominio.md)

## Publicar no catálogo comunitário

Use o [guia de publicação](publicacao.md) para revisar o manifesto, a nota, o ZIP e os testes. O [catálogo comunitário](https://github.com/stablyai/orca-community-plugins) indexa a versão publicada. O [status da listagem](https://orca.dev/plugins/elourenco/legion-orca-bots) é independente da validação local.
