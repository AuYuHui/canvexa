Pod::Spec.new do |s|
  s.name           = 'CanvexaPresentationProbe'
  s.version        = '0.1.0'
  s.summary        = 'Window and drawable presentation probes for the Canvexa Benchmark.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Canvexa'
  s.homepage       = 'https://github.com/AuYuHui/canvexa'
  s.source         = { :git => 'https://github.com/AuYuHui/canvexa.git' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'react-native-skia'
  s.source_files = '*.{swift,h,mm}'
  s.pod_target_xcconfig = {
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20',
    'HEADER_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/../../../node_modules/react-native-skia/cpp/dawn/include"'
  }
end
