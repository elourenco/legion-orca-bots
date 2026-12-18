![Legion · Plugin para Orca — Entregas, decisões e perfis de bots](docs/assets/banner.svg)

<p align="center">
  <a href="#instalação"><strong>Instalar</strong></a> ·
  <a href="#fluxo-e-equipe">Painel</a> ·
  <a href="plugin/paineis.png">Telas</a> ·
  <a href="#guias">Guias</a> ·
  <a href="https://github.com/elourenco/legion-orca-bots/releases/latest">Versões</a>
</p>

O **Legion** é um plugin para o **Orca Desktop**. Veja quais entregas dos bots aguardam sua decisão, compare os pareceres de cada revisão e responda na conversa de origem.

## Instalação

O plugin requer Orca Desktop 1.4.312+ e CLI local. No **Orca 1.4.313**, comece pelo catálogo comunitário.

1. Em **Plugins → Buscar plugins**, escolha **Legion**, de **elourenco** (`elourenco.legion`).
2. Revise o **Acesso total** do worker Node e as permissões `storage:own` e `workspace:read`. Instale e confira se aparece **Ativado**.
3. Se precisar de um bot, abra **Espaços de Trabalho → Bots → + → Novo bot → Mac local**. Informe nome, identidade e agente. O vínculo individual a um projeto é opcional. Clique em **Criar**.

O Orca gerencia a criação de bots e grupos e inicia a primeira conversa antes da instalação dos perfis.

Para abrir o painel a partir de uma sala de grupo, volte a um workspace de projeto e selecione **Legion → Fluxo** na lateral direita. Veja também as [alternativas por pasta ou URL Git](docs/plugin.md#instalação).

## Fluxo, Equipe e Configuração

<a href="docs/assets/painel.svg"><img src="docs/assets/painel.svg" width="100%" alt="Fluxo lê os itens de um bot e permite abrir a conversa. Equipe usa os cadastros locais para preparar um instalador que você revisa e aplica separadamente."></a>

**Fluxo** atualiza a lista de bots locais ao reexibir o painel, ao clicar em **Atualizar** e a cada 30 segundos enquanto a lista está visível sem bot selecionado. Escolha um bot. O painel prioriza itens marcados como **Precisa de você**. Consulte o tempo por estado em **Atividade** e os pareceres por revisão em **Marcos**, quando registrados. Use **Conversa** para chats individuais. Para itens de grupo, abra a sala coletiva em **Bots**.

**Equipe** orienta a configuração de um **Projeto único** ou **Grupo de projetos** definido manualmente. Retome um rascunho ou prepare os cadastros a partir do escopo comum. Confira por papel o agente, o modelo, o esforço e os acessos de cada bot. Clique em **Preparar instalador → Salvar legion.pyz**. Feche o Orca e [revise as mudanças](docs/plugin.md#configurar-ou-atualizar-os-perfis) antes de aplicá-las. Atualizar o plugin preserva os perfis.

Em **Configuração**, ajuste a [atualização automática e a abertura do histórico](docs/plugin.md#preferências-do-painel) para todos os bots nesta instalação.

Use Python 3.9+ para ler os marcos e gerar o instalador. Aplique os perfis no macOS ou Linux.

## Guias

| Guia | O que você encontra |
| --- | --- |
| [Plugin no Orca](docs/plugin.md) | Instalação pelo catálogo, pasta ou Git, atualização, permissões e recuperação. |
| [Equipe e perfis](docs/equipe.md) | Funções dos bots, instruções de cada perfil e skills disponíveis. |
| [Orquestração](docs/orquestracao.md) | Primeira triagem, cinco rotas de trabalho e critérios de aprovação. |
| [Pacote portátil](docs/instalacao.md) | Instalação com `instalar.py`, provedores, modelos, MCPs e conectores. |
| [Publicação](docs/publicacao.md) | Validação do ZIP, notas de versão e publicação após o merge. |

[Referência offline](Referencia.html) · [CI](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml) · [Licença MIT](LICENSE) · [Créditos](skills/NOTICE.md)
