# Instalação offline e pacote portátil

[Legion](../README.md) · [Plugin](plugin.md) · [Equipe](equipe.md) · [Orquestração](orquestracao.md) · [Publicação](publicacao.md)

## Comece com o Orchestrator

A experiência por domínio usa o `legion.pyz` gerado pelo próprio painel. Em **Equipe → Ativação**, confira o cadastro, compare a identidade proposta e prepare o instalador. O pacote inclui a SOUL.md do orquestrador, a skill de coordenação e a referência ao coordenador local.

1. Salve `legion.pyz` em uma pasta de sua escolha. Para ler os arquivos propostos em uma pasta nova, execute `python3 legion.pyz --extrair ./revisao-legion`.
2. Feche o Orca. Execute `python3 legion.pyz`, revise as divergências e confirme a aplicação. O instalador exige confirmação explícita para substituir arquivos divergentes ou transferir um vínculo anterior.
3. Reabra o Orca em uma conversa nova com o orquestrador. Em **Equipe → Diagnóstico**, confirme o cadastro e a cobertura dos projetos. Use a [verificação de provedores](provedores.md) antes de lançar subagentes.

O instalador é compatível com macOS e Linux e requer Python 3.9+. O coordenador usa Node.js com `node:sqlite`. O diagnóstico de execução bloqueia o despacho em Linux enquanto o transporte isolado ao provedor estiver sem validação. A ativação local usa um backup verificável. [Prévia por hash e recuperação](instalacao-dominio.md)

## Pacote portátil histórico

O ZIP de versões publicadas também contém o instalador original, a configuração de referência e [Referencia.html](../Referencia.html). Esse material descreve perfis de bot do modo anterior. Use-o para inspecionar prompts e skills ou manter uma instalação legada existente. Para levar um cadastro antigo ao modo por domínio, use [Equipe → Migração](equipe.md#migração-de-cadastros-anteriores). O [guia da v0.1.14](https://github.com/elourenco/legion-orca-bots/blob/v0.1.14/docs/instalacao.md) preserva os detalhes históricos do pacote e dos filtros por perfil.

### Inspecionar e comparar perfis offline

Baixe o ZIP da [versão desejada](https://github.com/elourenco/legion-orca-bots/releases) e execute os comandos na raiz do pacote extraído. O arquivo [config.json](../config.json) é a configuração do instalador portátil. O formulário HTML traz uma cópia separada e pode ser aberto localmente.

```sh
python3 instalar.py --bot "QA Engineer" --gerar ./perfis-para-revisao
python3 instalar.py --bot "QA Engineer" --verificar
```

`--gerar` cria uma cópia em pasta nova, sem exigir cadastro no Orca. `--verificar` compara os arquivos esperados com um cadastro existente na raiz padrão `~/.orca/bots`. Use `--raiz` para consultar outra pasta. Com `--skill`, a comparação pode ser limitada a uma skill. O código de saída informa divergências e cadastros ausentes.

Se mantiver uma instalação legada, simule a operação sem `--aplicar` e revise diferenças, principalmente de SOUL.md. O instalador legado substitui arquivos divergentes selecionados na aplicação. Mantenha o Orca fechado para gravar. Ele guarda os arquivos substituídos em `backup-orca-*` e lista os novos caminhos em `novos.json`. Para recuperar, compare os arquivos atuais e restaure somente a mudança aprovada, preservando edições posteriores. Esse mecanismo é separado do backup do `legion.pyz`.

### Simular o fluxo adaptativo

O roteador de referência roda offline com Python 3.9+. Ele calcula etapas a partir de indicadores, sem iniciar uma sessão no Orca. Para editar ou validar a estratégia do domínio, use a [simulação do editor de Rotas](rotas.md#simulação).

```sh
python3 skills/legion-orchestrator/rota.py consulta
python3 skills/legion-orchestrator/rota.py entrega --local
python3 skills/legion-orchestrator/rota.py entrega --integracao --docs --design-review
python3 skills/legion-orchestrator/rota.py entrega --critico --capacidade 1
```
