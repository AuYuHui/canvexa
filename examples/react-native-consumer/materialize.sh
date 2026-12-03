#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 1 ]; then
  printf 'Usage: bash examples/react-native-consumer/materialize.sh /path/to/new-consumer-directory\n' >&2
  exit 1
fi

example_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(cd -- "$example_dir/../.." && pwd -P)
parent=$(cd -- "$(dirname -- "$1")" && pwd -P)
destination="$parent/$(basename -- "$1")"
case "$destination/" in
  "$repo/"*) printf 'The release consumer must be outside the Canvexa workspace.\n' >&2; exit 1 ;;
esac

mkdir -- "$destination"
cp -- "$example_dir/"{app.json,index.ts,package.json,pnpm-workspace.yaml,tsconfig.json} "$destination/"
cp -R -- "$example_dir/src" "$destination/"
mkdir -- "$destination/vendor"

pnpm --dir "$repo" --filter @canvexa/example-card... --filter @canvexa/react-native... run build
for package in core example-card react-native; do
  pnpm --dir "$repo/packages/$package" pack --pack-destination "$destination/vendor"
done
