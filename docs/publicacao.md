# Publicação de versões

[Legion](../README.md) · [Plugin](plugin.md) · [Equipe](equipe.md) · [Orquestração](orquestracao.md) · [Pacote portátil](instalacao.md) · **Publicação**

Execute os comandos na raiz do clone Git. Para instalar uma versão publicada, use o [guia do plugin](plugin.md#instalação).

## Preparar o PR

Antes de finalizar cada PR, atualize a referência da base e prepare o próximo patch no [manifesto](../orca-plugin.json). Inclua o arquivo no PR. Se outro PR entrar antes, atualize a base e repita a preparação.

```sh
git fetch origin main --tags
bash scripts/versao.sh --preparar origin/main
orca plugin validate . --json
orca plugin inspect . --json
```

## Notas de versão

Adicione ao PR um arquivo novo em `releases/<assunto>.md`, com nome único e sem número de versão. Use `releases/legion-communication.md` no repositório como exemplo. Escreva em português para quem instala o pacote.

```md
## Título que descreve a mudança

Explique o que mudou, quem é afetado e o efeito no uso. Inclua limitações relevantes.

### Como atualizar

Indique o que aplicar, o que preservar e como verificar. Se nenhuma ação for necessária, diga isso.
```

A CI confere o arquivo novo, o título, o resumo e a orientação de atualização. Para revisar `dist/notas.md` após o commit, execute `python3 scripts/pacote.py v0.0.0 --base "$(git merge-base origin/main HEAD)"`. O pacote usa a nota e o rodapé da revisão testada. A publicação acrescenta os links da versão anterior, quando houver, e do PR. Não edite notas de versões anteriores para anunciar uma mudança nova.

## Publicação automática

O [GitHub Actions](https://github.com/elourenco/legion-orca-bots/actions/workflows/orca.yml) testa o ZIP nos PRs para a `main` e nos pushes para essa branch. Só o merge de um PR na `main` inicia a publicação. A CI exige o patch seguinte ao manifesto da base ou, na primeira versão do plugin, à última tag estável alcançável pela base. O manifesto, a tag e o ZIP usam a versão do mesmo commit integrado.

Após validar o pacote na `main`, o workflow confirma na API do GitHub que o SHA do push corresponde ao merge de um PR para essa branch. Um push direto encerra o fluxo após a validação.

O job de publicação roda em fila. Ele testa a instalação em uma pasta temporária, cria a tag e envia o ZIP e o SHA-256 para um rascunho. Se o envio falhar, reexecute o job **Publicar versão** no mesmo evento. Ele reutiliza a tag e o rascunho da revisão e preserva releases já publicadas.

Os scripts de publicação ficam no repositório Git. Na raiz do clone, gere o pacote do último commit em `dist/`, simule a publicação e valide os contratos do plugin, a instalação em diretórios temporários e os filtros de leitura das integrações.

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar-release.sh
node --test scripts/*.test.mjs
python3 scripts/testar-plugin.py
python3 scripts/testar-painel.py
orca plugin check . --json
```

## Conferir a captura do painel

Antes de usar `orca plugin shot`, abra **Fluxo** e aguarde o nome acessível **Fluxo do Legion carregado**. Em testes pelo DOM, aguarde `#flow:not([hidden])[data-state="ready"][aria-busy="false"]` e confira o contador de bots ou o quadro do bot selecionado. O estado `error` deve exibir o aviso de falha e só serve como evidência de erro. Em **Equipe**, aguarde a conclusão da leitura dos rascunhos e confira o conteúdo esperado.

O Orca 1.4.313 pode devolver `settled: true` com o HTML ainda em “Lendo os perfis locais…”. Descarte capturas que mostrem apenas carregamento ou que não correspondam ao estado verificado.

## Auditoria da configuração de referência

O teste de instalação executa o roteador extraído do ZIP para conferir os cinco níveis, a ordem de aprovação, a revisão de arquitetura, os limites de paralelismo e a separação entre preparação e aceite.

O teste do ZIP gera os oito perfis, compara a referência offline com os prompts do pacote e simula a instalação em registros temporários. Também testa a atualização de uma equipe sem Product Designer, a reaplicação sem mudanças e a restauração de recursos do Diagram Design sem substituir as Almas.

Para conferir sua instalação, execute `python3 instalar.py --verificar` e peça o diagnóstico ao Orchestrator. A verificação compara arquivos. Login, permissões, cota e execução de uma tarefa completa precisam ser validados no seu ambiente.

Para acompanhar a distribuição no Orca, consulte [Publicar no catálogo comunitário](plugin.md#publicar-no-catálogo-comunitário).
