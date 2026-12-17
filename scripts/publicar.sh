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
state=$(gh api --paginate "$repo/releases?per_page=100" \
  --jq ".[] | select(.tag_name == \"$version\") | if .draft then \"draft\" else \"published\" end")
if [[ "$state" == published ]]; then
  echo "A release $version já foi publicada."
  exit 0
fi
if [[ -n "$state" && "$state" != draft ]]; then
  echo "Estado inesperado da release $version." >&2
  exit 1
fi

if ! git show-ref --verify --quiet "refs/tags/$version"; then
  gh api --method POST "$repo/git/refs" -f "ref=refs/tags/$version" -f "sha=$sha" --silent
fi

# As tags automáticas são leves. Uma colisão deve interromper o job, sem mover a tag.
remote_sha=$(gh api "$repo/commits/$version" --jq .sha)
[[ "$remote_sha" == "$sha" ]] || { echo "A tag aponta para outro commit." >&2; exit 1; }

previous=$(bash scripts/versao.sh --anterior)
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
gh release edit "$version" --draft=false --notes-file "$notes"
