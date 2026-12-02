# Canvexa · 拓画

**One Engine. Infinite Possibilities.**

一个引擎，无限可能。

A high-performance, extensible native 2D graphics and infinite canvas engine for React Native, powered by Skia.

## Development

Use Node.js 22.22.1 and pnpm 12.21.0 from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm benchmark:bundle
```

Run the native Skia benchmark on iOS with `pnpm benchmark:ios` or on Android with
`pnpm benchmark:android`. These commands generate the native projects from the Expo
configuration. The Android device needs Vulkan 1.1 support.

Canvexa uses `SkiaGraphiteView` as its rendering host. The benchmark opens with
`SkiaGraphiteView` and offers `Canvas` as a comparison baseline. Both hosts share
the scene and support pan and zoom replay, in-place text input, and surface
remounting. See the [M0 profile](docs/profiles/m0.md), [build matrix](docs/compatibility-matrix.md),
and [reproduction steps](docs/wp/WP01/P0/reproduction.md).

Additional workloads are available for image and video textures and for the
2,000 / 5,000 shape comparison. See [stress workloads](docs/profiles/stress.md).

The M1 TypeScript core and the example extension are under `packages/`.
Run `pnpm test` to exercise the public ESM entry points with Vitest. See the
[M1 implementation and verification record](docs/profiles/m1.md).
