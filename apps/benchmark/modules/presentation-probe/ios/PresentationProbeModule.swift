import ExpoModulesCore
import UIKit
import os

private let probeAtLaunch = ProcessInfo.processInfo.arguments.contains("--canvexa-probe-drawable")
private let editorHandoffProbeAtLaunch = ProcessInfo.processInfo.arguments.contains("--canvexa-probe-editor-handoff")
private let drawableLog = Logger(subsystem: "dev.canvexa.benchmark", category: "drawable")

public final class PresentationProbeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CanvexaPresentationProbe")

    Function("supportsDrawablePresentation") {
      #if targetEnvironment(simulator)
      return false
      #else
      return true
      #endif
    }
    Function("probeDrawableAtLaunch") { probeAtLaunch }
    Function("probeEditorHandoffAtLaunch") { editorHandoffProbeAtLaunch }
    Function("reportDrawableProbe") { (report: String) in
      if probeAtLaunch || editorHandoffProbeAtLaunch {
        drawableLog.notice("[Canvexa drawable probe] \(report, privacy: .public)")
        FileHandle.standardError.write(Data("[Canvexa drawable probe] \(report)\n".utf8))
      }
    }

    AsyncFunction("sampleWindow") { (parentTag: Int) -> [String: Any]? in
      return MainActor.assumeIsolated { self.sampleWindow(parentTag: parentTag) }
    }.runOnQueue(.main)

    AsyncFunction("armDrawable") { (parentTag: Int, requestId: Int) -> String in
      return MainActor.assumeIsolated {
        guard let view = self.appContext?.findView(withTag: parentTag, ofType: UIView.self) else { return "view-unavailable" }
        guard let window = view.window, !view.isHidden, !window.isHidden else { return "window-unavailable" }
        guard window.windowScene?.activationState == .foregroundActive else { return "window-inactive" }
        return CanvexaMetalProbe.arm(in: view, requestId: requestId)
      }
    }.runOnQueue(.main)

    AsyncFunction("sampleDrawable") { (parentTag: Int, requestId: Int) -> [String: Any]? in
      return MainActor.assumeIsolated {
        guard let view = self.activeView(parentTag: parentTag) else { return nil }
        return CanvexaMetalProbe.sample(in: view, requestId: requestId)
      }
    }.runOnQueue(.main)
  }

  @MainActor
  private func activeView(parentTag: Int) -> UIView? {
    guard
      let view = appContext?.findView(withTag: parentTag, ofType: UIView.self),
      let window = view.window, !view.isHidden, !window.isHidden,
      window.windowScene?.activationState == .foregroundActive
    else { return nil }
    return view
  }

  @MainActor
  private func sampleWindow(parentTag: Int) -> [String: Any]? {
    guard
      let parent = appContext?.findView(withTag: parentTag, ofType: UIView.self),
      let window = parent.window, !parent.isHidden, !window.isHidden
    else { return nil }

    let region = parent.convert(parent.bounds, to: window)
    guard region.width > 0, region.height > 0, window.bounds.contains(region) else { return nil }

    let start = CACurrentMediaTime()
    let size = CGSize(width: 128, height: 128)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    format.preferredRange = .standard

    var complete = false
    let snapshot = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      renderer.cgContext.scaleBy(x: size.width / region.width, y: size.height / region.height)
      renderer.cgContext.translateBy(x: -region.minX, y: -region.minY)
      complete = window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
    }
    guard complete, let image = snapshot.cgImage else { return nil }

    return decode(image, start: start)
  }

  private func decode(_ image: CGImage, start: CFTimeInterval) -> [String: Any]? {
    // The marker grid is shared with the Android probe and the Graphite recording.
    let size = 128
    var pixels = [UInt8](repeating: 0, count: size * size)
    return pixels.withUnsafeMutableBytes { storage in
      guard let context = CGContext(
        data: storage.baseAddress, width: size, height: size, bitsPerComponent: 8,
        bytesPerRow: size, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
      ) else { return nil }

      context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
      var words = [Int](repeating: 0, count: 4)
      for cell in 0..<64 {
        let x = 3 + (cell % 8) * 2
        let y = 3 + (cell / 8) * 2
        if storage[y * size + x] < 128 { words[cell / 16] |= 1 << (cell % 16) }
      }
      guard words[0] == 0xb149 else { return nil }
      return [
        "documentGeneration": words[1], "sceneRevision": words[2], "requestId": words[3],
        "readbackMs": (CACurrentMediaTime() - start) * 1000,
      ]
    }
  }
}
