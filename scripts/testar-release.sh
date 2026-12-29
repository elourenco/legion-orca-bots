#!/usr/bin/env bash
# Exercita a publicação em um repositório descartável, com o gh simulado.
set -euo pipefail
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
mkdir "$sandbox/scripts" "$sandbox/dist"
cp scripts/{versao.sh,versao.py,publicar.sh,pacote.py,notas.md} "$sandbox/scripts/"
cd "$sandbox"
git init -q -b main
git config user.name Test
git config user.email test@example.org
git add scripts
git commit -qm initial
git tag -a v0.1.0 -m initial
git tag v0.1.9
git tag v0.1.11
git tag v0.1.12-rc.1
export BASE_SHA=$(git rev-parse HEAD)

git switch -qc outra-frente
git commit -q --allow-empty -m outra-frente
git tag v4.0.0
git switch -q main
git update-ref refs/remotes/origin/main "$BASE_SHA"

mkdir -p releases docs/assets plugin/fixtures plugin/locales
printf '## Nova opção\n\nEscolha no chat.\n\n### Como atualizar\n\nAbra outra conversa.\n' > releases/chat.md
printf '{"id":"legion","version":"0.1.11","main":"plugin/worker.mjs"}\n' > orca-plugin.json
touch LICENSE docs/plugin.md plugin/{worker.mjs,index.html,painel.css,icone.png,helper.py}
touch plugin/{worker.test.mjs,fixture.png,fixtures/teste.html,locales/en.mjs,locales/notas.md}
touch docs/{equipe.md,orquestracao.md,publicacao.md,painel.html,assets/painel.svg,rascunho.md}
git add releases docs plugin orca-plugin.json LICENSE
git commit -qm merge

# A preparação é idempotente e a verificação só olha para o manifesto do commit.
if bash scripts/versao.sh --conferir "$BASE_SHA" 2>/dev/null; then exit 1; fi
[[ "$(bash scripts/versao.sh --preparar)" == v0.1.12 ]]
cp orca-plugin.json preparado.json
[[ "$(bash scripts/versao.sh --preparar)" == v0.1.12 ]]
cmp preparado.json orca-plugin.json
if bash scripts/versao.sh --conferir "$BASE_SHA" 2>/dev/null; then exit 1; fi
git add orca-plugin.json
git commit -q --amend --no-edit
[[ "$(bash scripts/versao.sh --conferir "$BASE_SHA")" == v0.1.12 ]]
[[ "$(bash scripts/versao.sh --anterior "$BASE_SHA")" == v0.1.11 ]]

# O próximo PR pode ser validado enquanto a release anterior ainda está na fila.
git switch -qc proxima-versao
[[ "$(bash scripts/versao.sh --preparar HEAD)" == v0.1.13 ]]
git add orca-plugin.json
git commit -qm proxima-versao
[[ "$(bash scripts/versao.sh --conferir HEAD^)" == v0.1.13 ]]
git switch -q main
git switch -qc versao-secundaria
[[ "$(bash scripts/versao.sh --preparar HEAD --minor)" == v0.2.0 ]]
git add orca-plugin.json
git commit -qm versao-secundaria
[[ "$(bash scripts/versao.sh --conferir HEAD^)" == v0.2.0 ]]
# Pular uma versão secundária continua recusado, e as duas opções juntas também.
sed -i.bak 's/"version": "0.2.0"/"version": "0.3.0"/' orca-plugin.json && rm orca-plugin.json.bak
git add orca-plugin.json
git commit -q --amend --no-edit
if bash scripts/versao.sh --conferir HEAD^ 2>/dev/null; then exit 1; fi
if bash scripts/versao.sh --preparar HEAD --minor --major 2>/dev/null; then exit 1; fi
git switch -q main
git switch -qc versao-principal
[[ "$(bash scripts/versao.sh --preparar HEAD --major)" == v1.0.0 ]]
git add orca-plugin.json
git commit -qm versao-principal
[[ "$(bash scripts/versao.sh --conferir HEAD^)" == v1.0.0 ]]
[[ "$(bash scripts/versao.sh --preparar HEAD)" == v1.0.1 ]]
git add orca-plugin.json
git commit -qm patch
[[ "$(bash scripts/versao.sh --conferir HEAD^)" == v1.0.1 ]]
if bash scripts/versao.sh --conferir HEAD^^ 2>/dev/null; then exit 1; fi
git switch -q main
git tag v0.1.12 "$BASE_SHA"
if bash scripts/versao.sh --conferir "$BASE_SHA" 2>/dev/null; then exit 1; fi
git tag -d v0.1.12 >/dev/null

export GITHUB_REPOSITORY=example/test PR_NUMBER=10 PYTHONPATH=scripts
export PATH="$sandbox:$PATH"
cat > gh <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
  'api --paginate') cat state; [[ ! -e newer ]] || cat newer ;;
  'api repos/example/test/git/matching-refs/tags/v0.1.12') cat remote-tag ;;
  'api --method')
    [[ "$*" == *"ref=refs/tags/v0.1.12 -f sha=$(git rev-parse HEAD)"* ]]
    echo tag >> calls
    printf 'commit %s\n' "$(git rev-parse HEAD)" > remote-tag
    exit 1 # O servidor criou a referência, mas a resposta da mutação foi perdida.
    ;;
  'release create') echo create >> calls; cp "${!#}" draft.md; printf 'v0.1.12\tdraft\n' > state ;;
  'release upload') echo upload >> calls; [[ ! -e fail-upload ]] ;;
  'release edit')
    [[ "$*" == *--latest=false* ]]
    echo publish >> calls
    cmp draft.md "${!#}"
    printf 'v0.1.12\tpublished\n' > state
    ;;
  *) exit 2 ;;
esac
MOCK
chmod +x gh

# O ZIP, a versão e as notas precisam vir do commit, mesmo com edições locais.
echo local > releases/chat.md
echo local > scripts/notas.md
echo local > orca-plugin.json
python3 - <<'PY'
import os
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from pacote import build, release_notes

dist = Path("dist")
# Exercita o seletor do plugin com uma árvore mínima. A CI também testa o ZIP inteiro.
with patch("pacote.FILES", ()), patch("pacote.validate"):
    build(None, "HEAD", dist, os.environ["BASE_SHA"])
try:
    build("v0.1.13", "HEAD", dist, os.environ["BASE_SHA"])
except ValueError as error:
    assert "diverge" in str(error), error
else:
    raise AssertionError("Versão diferente do manifesto aceita.")

package = "legion-orca-bots-v0.1.12"
with ZipFile(dist / f"{package}.zip") as archive:
    paths = {name.removeprefix(f"{package}/") for name in archive.namelist() if not name.endswith("/")}
    assert {path for path in paths if path.startswith("plugin/")} == {
        "plugin/worker.mjs", "plugin/index.html", "plugin/painel.css",
        "plugin/icone.png", "plugin/helper.py", "plugin/locales/en.mjs",
    }
    assert b'"version": "0.1.12"' in archive.read(f"{package}/orca-plugin.json")
    assert {path for path in paths if path.startswith("docs/")} == {
        "docs/plugin.md", "docs/equipe.md", "docs/orquestracao.md",
        "docs/publicacao.md", "docs/painel.html", "docs/assets/painel.svg",
    }

digest = (dist / f"{package}.zip.sha256").read_text().split()[0]
notes = (dist / "notas.md").read_text()
assert notes.startswith("## Nova opção\n")
assert f"https://github.com/example/test/releases/download/v0.1.12/{package}.zip.sha256" in notes
assert "https://github.com/example/test/blob/v0.1.12/docs/plugin.md" in notes
assert digest in notes and "@TAG@" not in notes and "@SHA256@" not in notes
try:
    release_notes("HEAD", "HEAD", "v0.1.12", digest)
except ValueError:
    pass
else:
    raise AssertionError("A nota anterior foi reutilizada sem alteração.")
PY

# Consulta com erro não equivale a uma release ausente.
if bash scripts/publicar.sh v0.1.12 2>/dev/null; then exit 1; fi
touch state
if bash scripts/publicar.sh v0.1.12 2>/dev/null; then exit 1; fi
[[ ! -e calls ]]
touch remote-tag fail-upload
if bash scripts/publicar.sh v0.1.13 2>/dev/null; then exit 1; fi
[[ ! -e calls ]]
if bash scripts/publicar.sh v0.1.12; then exit 1; fi
[[ "$(cat state)" == $'v0.1.12\tdraft' ]]
grep -Fq '[Comparar com v0.1.11](https://github.com/example/test/compare/v0.1.11...v0.1.12) · [PR #10](https://github.com/example/test/pull/10)' draft.md
rm fail-upload
printf 'v0.1.13\tpublished\n' > newer
bash scripts/publicar.sh v0.1.12
bash scripts/publicar.sh v0.1.12
printf 'commit %s\n' "$BASE_SHA" > remote-tag
if bash scripts/publicar.sh v0.1.12 2>/dev/null; then exit 1; fi
[[ "$(cat calls)" == $'tag\ncreate\nupload\nupload\npublish' ]]
printf '\037\213\000fixture' > scripts/state.sqlite.gz
git add scripts/state.sqlite.gz
git commit -qm binario
python3 - <<'CHECK'
from pacote import check_binaries
try:
    check_binaries("HEAD")
except ValueError as error:
    assert "scripts/state.sqlite.gz" in str(error)
else:
    raise AssertionError("Binário fora do ZIP passou na validação")
CHECK
echo "Manifesto, ZIP, notas, colisão, falhas de consulta e upload e reexecução verificados."

printf '## Sem orientação\n\nResumo.\n' > releases/incompleta.md
git add releases/incompleta.md
git commit -qm incompleta
python3 - <<'PY'
from pacote import release_notes

for base, expected in [("HEAD^", "Como atualizar"), ("HEAD^^^", "única nota")]:
    try:
        release_notes("HEAD", base, "v0.1.12", "0" * 64)
    except ValueError as error:
        assert expected in str(error), error
    else:
        raise AssertionError(f"Nota inválida aceita para {base}")
PY
