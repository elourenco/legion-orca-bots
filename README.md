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

Use o **Orca Desktop 1.4.312 ou posterior** com a CLI local disponível.

1. Em **Configurações → Plugins → Adicionar plugin**, escolha **De uma URL Git** e cole este endereço.

   `https://github.com/elourenco/legion-orca-bots.git`

2. Confira o publicador, a versão e o [acesso total do worker local](docs/plugin.md#acessos-e-recuperação) antes de ativar o plugin.
3. Abra um **workspace de projeto**. Na lateral direita, selecione **Legion → Fluxo** e escolha um bot local.

Se ainda não tiver um bot, crie um pelo **+** do Orca e [configure o Orchestrator](docs/plugin.md#configurar-ou-atualizar-os-perfis).

## Fluxo e Equipe

<a href="docs/assets/painel.svg"><img src="docs/assets/painel.svg" width="100%" alt="Fluxo lê os itens de um bot e permite abrir a conversa. Equipe usa os cadastros locais para preparar um instalador que você revisa e aplica separadamente."></a>

**Fluxo** prioriza itens marcados como **Precisa de você**. Consulte o tempo por estado em **Atividade** e os pareceres por revisão em **Marcos**, quando registrados. Clique em **Conversa** para abrir o chat do item.

**Equipe** permite vincular até oito papéis aos bots cadastrados. Escolha os perfis e clique em **Preparar instalador → Salvar legion.pyz**. Feche o Orca e [revise as mudanças](docs/plugin.md#configurar-ou-atualizar-os-perfis) antes de aplicá-las. Atualizar o plugin preserva os perfis.

Use Python 3.9+ para ler os marcos e gerar o instalador. Aplique os perfis no macOS ou Linux.

## Guias

| Guia | O que você encontra |
| --- | --- |
| [Plugin no Orca](docs/plugin.md) | Instalação por pasta ou Git, atualização, permissões e recuperação. |
| [Equipe e perfis](docs/equipe.md) | Funções dos bots, instruções de cada perfil e skills disponíveis. |
| [Orquestração](docs/orquestracao.md) | Primeira triagem, cinco rotas de trabalho e critérios de aprovação. |
| [Pacote portátil](docs/instalacao.md) | Instalação com `instalar.py`, provedores, modelos, MCPs e conectores. |
| [Publicação](docs/publicacao.md) | Validação do ZIP, notas de versão e publicação após o merge. |

[Referência offline](Referencia.html) · [CI](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml) · [Licença MIT](LICENSE) · [Créditos](skills/NOTICE.md)
