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

node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const dest = process.argv[1];
  const pkgPath = path.join(dest, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const tarballs = fs.readdirSync(path.join(dest, "vendor"));
  const map = {
    "@canvexa/core": /^canvexa-core-.*\.tgz$/,
    "@canvexa/example-card": /^canvexa-example-card-.*\.tgz$/,
    "@canvexa/react-native": /^canvexa-react-native-.*\.tgz$/,
  };
  for (const [name, pattern] of Object.entries(map)) {
    const match = tarballs.find((f) => pattern.test(f));
    if (!match) throw new Error(`Missing packed tarball for ${name}`);
    pkg.dependencies[name] = `file:vendor/${match}`;
  }
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  const coreTarball = tarballs.find((f) => map["@canvexa/core"].test(f));
  const wsPath = path.join(dest, "pnpm-workspace.yaml");
  fs.writeFileSync(wsPath, `overrides:\n  \x27@canvexa/core\x27: \x27file:vendor/${coreTarball}\x27\n`);
' "$destination"
