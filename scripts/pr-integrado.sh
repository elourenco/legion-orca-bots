#!/usr/bin/env bash
set -euo pipefail

# Um commit pode estar associado a um PR sem ser o resultado do merge.
# O vínculo pode levar alguns segundos para aparecer após a atualização da main.
for delay in 0 2 4; do
  if ((delay)); then sleep "$delay"; fi
  pr=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls" --paginate \
    --jq ".[] | select(.merged_at != null and .base.ref == \"main\" and
          .base.repo.full_name == \"$GITHUB_REPOSITORY\" and
          .merge_commit_sha == \"$GITHUB_SHA\") | .number")
  if [[ -n "$pr" ]]; then
    [[ "$pr" =~ ^[0-9]+$ ]] || { echo "PR ambíguo para $GITHUB_SHA" >&2; exit 1; }
    echo "$pr"
    exit 0
  fi
done
echo "Nenhum PR integrado neste SHA. Publicação ignorada." >&2
