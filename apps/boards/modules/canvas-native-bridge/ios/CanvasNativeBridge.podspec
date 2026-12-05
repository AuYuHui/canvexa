Pod::Spec.new do |s|
  s.name           = 'CanvasNativeBridge'
  s.version        = '0.1.0'
  s.summary        = 'Native PDF page rendering, hardware keyboard shortcuts, and drag-and-drop bridge for Canvexa Boards.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Canvexa'
  s.homepage       = 'https://github.com/AuYuHui/canvexa'
  s.source         = { :git => 'https://github.com/AuYuHui/canvexa.git' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'PDFKit', 'UIKit', 'UniformTypeIdentifiers', 'GameController'
  s.source_files   = '*.swift'
end
