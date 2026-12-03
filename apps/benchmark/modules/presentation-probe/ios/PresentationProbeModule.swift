import ExpoModulesCore
import QuartzCore
import UIKit
import os

private let probeAtLaunch = ProcessInfo.processInfo.arguments.contains("--canvexa-probe-drawable")
private let editorHandoffProbeAtLaunch = ProcessInfo.processInfo.arguments.contains("--canvexa-probe-editor-handoff")
private let b05EditorHandoffAtLaunch = ProcessInfo.processInfo.arguments.contains("--canvexa-b05-editor-handoff")
private let b10EffectAtLaunch = ProcessInfo.processInfo.arguments.contains("--canvexa-b10-first-effect")
private let b10AtLaunch = b10EffectAtLaunch || ProcessInfo.processInfo.arguments.contains("--canvexa-b10-cold")
private let hostReplayAtLaunch = ["graphite", "canvas"].first { host in
  ProcessInfo.processInfo.arguments.contains("--canvexa-b01-replay-\(host)")
}
private let vectorReplayAtLaunch = ["b02", "b06"].first { fixture in
  ProcessInfo.processInfo.arguments.contains("--canvexa-\(fixture)-replay")
}
private let vectorPendingLimit = ProcessInfo.processInfo.arguments.contains("--canvexa-vector-pending-1") ? 1 : 2
private let drawableLog = Logger(subsystem: "dev.canvexa.benchmark", category: "drawable")

public final class CanvexaColdLaunchSubscriber: ExpoAppDelegateSubscriber {
  // Written during native app launch before the React runtime reads it.
  nonisolated(unsafe) fileprivate static var started: CFTimeInterval?

  public func appDelegateWillBeginInitialization() {
    Self.started = CACurrentMediaTime()
  }
}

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
    Function("b05EditorHandoffAtLaunch") { b05EditorHandoffAtLaunch }
    Function("b10AtLaunch") { b10AtLaunch }
    Function("b10EffectAtLaunch") { b10EffectAtLaunch }
    Function("b10LaunchElapsedMs") { (presentedTime: Double?) -> Double? in
      guard let started = CanvexaColdLaunchSubscriber.started else { return nil }
      return ((presentedTime ?? CACurrentMediaTime()) - started) * 1000
    }
    Function("reportB10") { (report: String) in
      FileHandle.standardError.write(Data("[Canvexa B10] \(report)\n".utf8))
    }
    Function("hostReplayAtLaunch") { hostReplayAtLaunch }
    Function("vectorReplayAtLaunch") { vectorReplayAtLaunch }
    Function("vectorPendingLimit") { vectorPendingLimit }
    Function("reportDrawableProbe") { (report: String) in
      if probeAtLaunch || editorHandoffProbeAtLaunch || b05EditorHandoffAtLaunch {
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

    AsyncFunction("armHostReplay") { (parentTag: Int) -> String in
      return MainActor.assumeIsolated {
        guard hostReplayAtLaunch != nil || vectorReplayAtLaunch != nil else { return "not-requested" }
        guard let view = self.activeView(parentTag: parentTag) else { return "window-inactive" }
        return CanvexaMetalProbe.armReplay(in: view)
      }
    }.runOnQueue(.main)

    AsyncFunction("finishHostReplay") { (parentTag: Int, completed: Bool, armRoundTripMs: Double) -> Bool in
      return MainActor.assumeIsolated {
        let fixture = vectorReplayAtLaunch ?? "b01"
        let host = hostReplayAtLaunch ?? "graphite"
        guard hostReplayAtLaunch != nil || vectorReplayAtLaunch != nil,
              let view = self.activeView(parentTag: parentTag),
              var capture = CanvexaMetalProbe.finishReplay(in: view),
              let frames = capture.removeValue(forKey: "samples") as? [[NSNumber]] else { return false }
        for start in stride(from: 0, to: frames.count, by: 64) {
          Self.writeReplay(["event": "drawables", "host": host, "offset": start,
                            "samples": Array(frames[start..<min(start + 64, frames.count)])], fixture: fixture)
        }
        capture["event"] = "replay-finished"
        capture["host"] = host
        capture["completed"] = completed
        capture["drawableCount"] = frames.count
        capture["armRoundTripMs"] = armRoundTripMs
        capture["screenMaximumHz"] = view.window?.windowScene?.screen.maximumFramesPerSecond
        capture["scale"] = view.window?.windowScene?.screen.scale
        capture["thermalState"] = ProcessInfo.processInfo.thermalState.rawValue
        if vectorReplayAtLaunch != nil {
          capture["pendingLimit"] = vectorPendingLimit
        }
        Self.writeReplay(capture, fixture: fixture)
        return true
      }
    }.runOnQueue(.main)
  }

  private static func writeReplay(_ record: [String: Any], fixture: String) {
    guard let json = try? JSONSerialization.data(withJSONObject: record) else { return }
    FileHandle.standardError.write(Data("[Canvexa \(fixture.uppercased()) drawable] ".utf8) + json + Data("\n".utf8))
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
