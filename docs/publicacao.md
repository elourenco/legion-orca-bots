# Publicação de versões

[Legion](../README.md) · [Plugin](plugin.md) · [Instalação offline](instalacao.md)

## Preparar o PR

Execute os comandos na raiz do clone Git. Atualize a referência da base e prepare o patch no [manifesto](../orca-plugin.json). Se outro PR entrar antes, atualize a base e repita a preparação.

```sh
git fetch origin main --tags
bash scripts/versao.sh --preparar origin/main
orca plugin validate . --json
orca plugin inspect . --json
```

Adicione `releases/<assunto>.md` com nome único, título, resumo e orientação de atualização. Use [a nota de comunicação](../releases/legion-communication.md) como exemplo. Explique o efeito para quem instala, o que precisa revisar na ativação e os limites da validação. Preserve as notas anteriores.

## Validar o pacote

```sh
python3 scripts/pacote.py v0.0.0
bash scripts/testar-release.sh
node --test scripts/*.test.mjs
python3 scripts/testar-plugin.py
orca plugin check . --json
```

O gerador usa arquivos rastreados na revisão Git empacotada. Para verificar o conjunto de notas do PR após o commit, execute `python3 scripts/pacote.py v0.0.0 --base "$(git merge-base origin/main HEAD)"` e confira `dist/notas.md`. Use Node.js com `node:sqlite` e Python 3.9 ou posterior.

Os testes locais exercitam contratos, permissões, migração, estados e instalação em registros descartáveis. As [provas do Orca isolado](orca-isolado.md) e dos [provedores com relay sintético](provedores.md#homologação) cobrem outra camada. Registre o que foi executado, a versão do Orca e os limites da evidência. Validação de pacote ou de fixture não comprova operação com conta, modelo, workspace ou conector real.

### Captura do painel

Abra o estado que pretende verificar antes de usar `orca plugin shot`. Em **Fluxo**, espere a lista ou a execução renderizar. Em **Equipe**, confirme o domínio, os controles esperados e a aba selecionada. Compare os estados relevantes em largura estreita e na visão ampliada. A resposta `settled: true` do Orca pode chegar antes de a interface trocar o carregamento pelo conteúdo.

## Publicação automática

O [workflow do GitHub Actions](../.github/workflows/orca.yml) testa o ZIP em PRs para a `main` e em pushes nessa branch. Após validar o pacote de um push, confirma se o SHA corresponde ao merge de um PR. Um push direto termina após a validação.

O job **Publicar versão** usa o SHA testado, confere o incremento de patch, cria a tag e envia o ZIP e o SHA-256. Em falha de envio, reexecute o job no mesmo evento. Ele reaproveita o rascunho da mesma revisão. Para corrigir uma versão já publicada, prepare um novo patch.

## Publicar no catálogo comunitário

Mantenha `orca-plugin.json` na raiz, o ID `legion` estável, licença e créditos, imagens sem dados privados e artefatos de release fora da árvore fonte. No commit final, confira também `orca plugin release-entry . --json`. O tópico de repositório `orca-plugin` e as [regras de inclusão](https://orca.dev/plugins/add) orientam a descoberta. Acompanhe [a listagem do Legion](https://orca.dev/plugins/elourenco/legion-orca-bots) depois da indexação.
