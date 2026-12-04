const { withXcodeProject } = require('expo/config-plugins');

/**
 * Patches/react-native-skia emits weak_import references to Canvexa's optional benchmark
 * presentation-probe symbols. Standalone apps without that native module must mark those
 * symbols as dynamic-lookup (-Wl,-U,...) so Apple ld links cleanly on iOS.
 */
const PROBE_WEAK_LDFLAGS = [
  '-Wl,-U,_CanvexaCreateProbeLayer',
  '-Wl,-U,_CanvexaProbeSurfaceChanged',
  '-Wl,-U,_CanvexaCopyDrawableTexture',
];

function stripQuotes(value) {
  return String(value).replace(/^"(.*)"$/, '$1');
}

function quoteFlag(flag) {
  return `"${flag}"`;
}

function appendWeakLdFlags(existing) {
  const list = Array.isArray(existing)
    ? [...existing]
    : typeof existing === 'string' && existing.trim().length > 0
      ? [existing]
      : ['"$(inherited)"'];

  const seen = new Set(list.map(stripQuotes));
  for (const flag of PROBE_WEAK_LDFLAGS) {
    if (!seen.has(flag)) {
      list.push(quoteFlag(flag));
      seen.add(flag);
    }
  }
  return list;
}

module.exports = function withSkiaProbeWeakLinks(config) {
  return withXcodeProject(config, (mod) => {
    const configurations = mod.modResults.pbxXCBuildConfigurationSection();
    for (const [key, entry] of Object.entries(configurations)) {
      if (key.endsWith('_comment') || !entry || typeof entry !== 'object') continue;
      const settings = entry.buildSettings;
      if (!settings || !settings.PRODUCT_NAME) continue;
      settings.OTHER_LDFLAGS = appendWeakLdFlags(settings.OTHER_LDFLAGS);
    }
    return mod;
  });
};
