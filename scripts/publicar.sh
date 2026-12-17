#!/usr/bin/env bash
set -euo pipefail

version=${1:?Informe a versão}
[[ "$version" == "$(bash scripts/versao.sh)" ]]
[[ "${PR_NUMBER:?}" =~ ^[0-9]+$ ]]
sha=$(git rev-parse HEAD)
archive="legion-orca-bots-$version.zip"
repo="repos/${GITHUB_REPOSITORY:?}"
(cd dist && sha256sum -c "$archive.sha256")

# A consulta deve terminar com sucesso antes de decidir se é preciso criar a release.
releases=$(gh api --paginate "$repo/releases?per_page=100" \
  --jq '.[] | [.tag_name, (if .draft then "draft" elif .prerelease then "prerelease" else "published" end)] | @tsv')
state=$(awk -F '\t' -v tag="$version" '$1 == tag {print $2}' <<< "$releases")
if [[ -n "$state" && "$state" != draft && "$state" != published ]]; then
  echo "Estado inesperado da release $version." >&2
  exit 1
fi

tag_object() {
  gh api "$repo/git/matching-refs/tags/$version" \
    --jq ".[] | select(.ref == \"refs/tags/$version\") | [.object.type, .object.sha] | join(\" \")"
}

remote=$(tag_object)
if [[ -z "$remote" && "$state" != published ]]; then
  if ! gh api --method POST "$repo/git/refs" -f "ref=refs/tags/$version" -f "sha=$sha" --silent; then
    echo "Criação da tag sem confirmação. Conferindo a referência remota." >&2
  fi
  remote=$(tag_object)
fi
while [[ "$remote" == 'tag '* ]]; do
  remote=$(gh api "$repo/git/tags/${remote#tag }" --jq '[.object.type, .object.sha] | join(" ")')
done
if [[ "$remote" != "commit $sha" ]]; then
  echo "A tag remota $version deve apontar para $sha." >&2
  exit 1
fi
if [[ "$state" == published ]]; then
  echo "A release $version já foi publicada."
  exit 0
fi

previous=$(bash scripts/versao.sh --anterior "${BASE_SHA:-HEAD^1}")
url="https://github.com/$GITHUB_REPOSITORY"
notes=dist/notas-publicacao.md
{
  cat dist/notas.md
  printf '\n'
  if [[ -n "$previous" ]]; then
    printf '[Comparar com %s](%s/compare/%s...%s) · ' "$previous" "$url" "$previous" "$version"
  fi
  printf '[PR #%s](%s/pull/%s)\n' "$PR_NUMBER" "$url" "$PR_NUMBER"
} > "$notes"

if [[ -z "$state" ]]; then
  gh release create "$version" --verify-tag --draft --target "$sha" \
    --title "Legion Orca Bots $version" --notes-file "$notes"
fi
# Só substituímos anexos em rascunhos. A publicação é a última operação.
gh release upload "$version" "dist/$archive" "dist/$archive.sha256" --clobber

# Uma reexecução antiga pode entrar na fila depois de uma versão mais nova.
newest=$(printf '%s\tpublished\n%s\n' "$version" "$releases" |
  awk -F '\t' '$2 == "published" && $1 ~ /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/ {print $1}' |
  sort -V | tail -n 1)
latest=false
if [[ "$newest" == "$version" ]]; then latest=true; fi
gh release edit "$version" --draft=false --latest="$latest" --notes-file "$notes"
