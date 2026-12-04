import ExpoModulesCore
import UIKit

public class CanvasPointerCursorModule: Module {
  private let controller = CanvasPointerCursorController()

  public func definition() -> ModuleDefinition {
    Name("CanvasPointerCursor")

    OnCreate {
      self.controller.attachIfReady()
    }

    Function("setCursor") { (cursor: String) in
      self.controller.setCursor(cursor)
    }

    OnDestroy {
      self.controller.detach()
    }
  }
}

private final class CanvasPointerCursorController: NSObject {
  private static let skiaRenderedCursors: Set<String> = [
    "nwse-resize",
    "nesw-resize",
    "ew-resize",
    "ns-resize",
    "rotate",
    "crosshair",
    "eraser",
  ]

  private var currentCursor: String = "default"
  private weak var attachedView: UIView?
  private var interaction: UIPointerInteraction?

  func attachIfReady() {
    DispatchQueue.main.async { [weak self] in
      self?.ensureAttached()
    }
  }

  func setCursor(_ cursor: String) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let normalized = cursor.isEmpty ? "default" : cursor
      guard self.currentCursor != normalized || self.attachedView == nil else { return }
      self.currentCursor = normalized
      self.ensureAttached()
      self.interaction?.invalidate()
    }
  }

  func detach() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let view = self.attachedView, let existing = self.interaction {
        view.removeInteraction(existing)
      }
      self.attachedView = nil
      self.interaction = nil
      self.currentCursor = "default"
    }
  }

  private func ensureAttached() {
    guard #available(iOS 13.4, *) else { return }
    guard let rootView = activeRootView() else { return }
    if attachedView === rootView, interaction != nil { return }
    if let oldView = attachedView, let oldInteraction = interaction {
      oldView.removeInteraction(oldInteraction)
    }
    let next = UIPointerInteraction(delegate: self)
    rootView.addInteraction(next)
    attachedView = rootView
    interaction = next
  }

  private func activeRootView() -> UIView? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    let window = activeScene?.windows.first(where: { $0.isKeyWindow }) ?? activeScene?.windows.first
    return window?.rootViewController?.view
  }
}

@available(iOS 13.4, *)
extension CanvasPointerCursorController: UIPointerInteractionDelegate {
  func pointerInteraction(
    _ interaction: UIPointerInteraction,
    regionFor request: UIPointerRegionRequest,
    defaultRegion: UIPointerRegion
  ) -> UIPointerRegion? {
    guard currentCursor != "default" else { return nil }
    let rect = interaction.view?.bounds ?? defaultRegion.rect
    return UIPointerRegion(rect: rect, identifier: currentCursor as NSString)
  }

  func pointerInteraction(
    _ interaction: UIPointerInteraction,
    styleFor region: UIPointerRegion
  ) -> UIPointerStyle? {
    guard currentCursor != "default" else { return nil }
    if Self.skiaRenderedCursors.contains(currentCursor) {
      return UIPointerStyle.hidden()
    }
    guard let path = CanvasPointerPaths.path(for: currentCursor) else { return nil }
    return UIPointerStyle(shape: .path(path), constrainedAxes: [])
  }
}

private enum CanvasPointerPaths {
  static func path(for cursor: String) -> UIBezierPath? {
    switch cursor {
    case "move":
      return fourWayMovePath()
    case "text":
      return textIBeamPath()
    case "grab":
      return ringPath(radius: 7.5, lineWidth: 2.2)
    case "grabbing":
      return UIBezierPath(ovalIn: CGRect(x: -5.5, y: -5.5, width: 11, height: 11))
    case "pointer":
      return UIBezierPath(ovalIn: CGRect(x: -4.5, y: -4.5, width: 9, height: 9))
    default:
      return nil
    }
  }

  private static func doubleArrowPath(angle: CGFloat) -> UIBezierPath {
    let shaftHalfLen: CGFloat = 4.2
    let shaftHalfThick: CGFloat = 1.3
    let headTip: CGFloat = 9.5
    let headHalfWidth: CGFloat = 4.5

    let p = UIBezierPath()
    p.move(to: CGPoint(x: -headTip, y: 0))
    p.addLine(to: CGPoint(x: -shaftHalfLen, y: -headHalfWidth))
    p.addLine(to: CGPoint(x: -shaftHalfLen, y: -shaftHalfThick))
    p.addLine(to: CGPoint(x: shaftHalfLen, y: -shaftHalfThick))
    p.addLine(to: CGPoint(x: shaftHalfLen, y: -headHalfWidth))
    p.addLine(to: CGPoint(x: headTip, y: 0))
    p.addLine(to: CGPoint(x: shaftHalfLen, y: headHalfWidth))
    p.addLine(to: CGPoint(x: shaftHalfLen, y: shaftHalfThick))
    p.addLine(to: CGPoint(x: -shaftHalfLen, y: shaftHalfThick))
    p.addLine(to: CGPoint(x: -shaftHalfLen, y: headHalfWidth))
    p.close()

    if angle != 0 {
      p.apply(CGAffineTransform(rotationAngle: angle))
    }
    return p
  }

  private static func fourWayMovePath() -> UIBezierPath {
    let combined = doubleArrowPath(angle: 0)
    combined.append(doubleArrowPath(angle: .pi / 2))
    return combined
  }

  private static func textIBeamPath() -> UIBezierPath {
    let p = UIBezierPath(rect: CGRect(x: -1, y: -9, width: 2, height: 18))
    p.append(UIBezierPath(rect: CGRect(x: -4.5, y: -9.5, width: 9, height: 1.8)))
    p.append(UIBezierPath(rect: CGRect(x: -4.5, y: 7.7, width: 9, height: 1.8)))
    return p
  }

  private static func ringPath(radius: CGFloat, lineWidth: CGFloat) -> UIBezierPath {
    let stroke = UIBezierPath(
      arcCenter: .zero,
      radius: radius,
      startAngle: 0,
      endAngle: .pi * 2,
      clockwise: true
    )
    let outlined = stroke.cgPath.copy(
      strokingWithWidth: lineWidth,
      lineCap: .round,
      lineJoin: .round,
      miterLimit: 4
    )
    return UIBezierPath(cgPath: outlined)
  }
}
