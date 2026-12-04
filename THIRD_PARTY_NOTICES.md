# Third-Party Notices

Canvexa is licensed under the Apache License, Version 2.0. This repository and its benchmark fixtures make use of the following third-party open-source packages and font assets.

## Runtime Dependencies

| Package | License | Usage |
|---|---|---|
| [`saxes`](https://github.com/lddubeau/saxes) | ISC | XML/SVG streaming parser in `@canvexa/core` |
| [`svgpath`](https://github.com/fontello/svgpath) | MIT | SVG path normalization and transforms in `@canvexa/core` |
| [`react-native-skia`](https://github.com/wcandillon/react-native-skia) | MIT | Skia V3 Graphite rendering peer dependency for `@canvexa/react-native` |
| [`react-native-reanimated`](https://github.com/software-mansion/react-native-reanimated) & [`react-native-worklets`](https://github.com/software-mansion/react-native-reanimated) | MIT | UI-thread worklet runtime and animations peer dependency |
| [`react-native-gesture-handler`](https://github.com/software-mansion/react-native-gesture-handler) | MIT | Native gesture stream peer dependency |

## Bundled Benchmark Font Fixtures (`apps/benchmark/assets/`)

The benchmark app includes subsetted Noto font fixtures (not published in `@canvexa/core` or `@canvexa/react-native` npm packages), redistributed under the SIL Open Font License 1.1 with their original license texts in `apps/benchmark/assets/licenses/`:

| Fixture | Upstream Source | License |
|---|---|---|
| `noto-sans-latin.ttf` | Google Fonts `NotoSans[wdth,wght].ttf` | [OFL 1.1](apps/benchmark/assets/licenses/noto-sans-OFL.txt) |
| `noto-sans-sc-fixture.ttf` | Google Fonts `NotoSansSC[wght].ttf` | [OFL 1.1](apps/benchmark/assets/licenses/noto-sans-sc-OFL.txt) |
| `b11-arabic.ttf` | Google Fonts `NotoSansArabic[wdth,wght].ttf` | [OFL 1.1](apps/benchmark/assets/licenses/b11-arabic-OFL.txt) |
| `b11-devanagari.ttf` | Google Fonts `NotoSansDevanagari[wdth,wght].ttf` | [OFL 1.1](apps/benchmark/assets/licenses/b11-devanagari-OFL.txt) |
| `b11-emoji.ttf` | Google Fonts Noto Emoji `Noto-COLRv1.ttf` (v2.051) | [OFL 1.1](apps/benchmark/assets/licenses/b11-emoji-OFL.txt) |
