import ExpoModulesCore
import UIKit

public class CanvasAccessibilityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CanvexaAccessibility")

    View(CanvasKeyboardView.self) {
      Events("onNavigationKey", "onReceiverFocus")
      Prop("active") { (view: CanvasKeyboardView, active: Bool) in
        view.setActive(active)
      }
    }
  }
}

final class CanvasKeyboardView: ExpoView {
  let onNavigationKey = EventDispatcher()
  let onReceiverFocus = EventDispatcher()
  private var active = false

  override var canBecomeFirstResponder: Bool { active }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isAccessibilityElement = false
    accessibilityElementsHidden = true
  }

  func setActive(_ value: Bool) {
    guard active != value else { return }
    active = value
    if active { scheduleFocus() }
    else if isFirstResponder { _ = resignFirstResponder() }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    scheduleFocus()
  }

  private func scheduleFocus() {
    guard active, window != nil else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.active, self.window != nil, !self.isFirstResponder else { return }
      if self.becomeFirstResponder() { self.onReceiverFocus(["focused": true]) }
    }
  }

  override func resignFirstResponder() -> Bool {
    let wasFirst = isFirstResponder
    let resigned = super.resignFirstResponder()
    if wasFirst && resigned { onReceiverFocus(["focused": false]) }
    return resigned
  }

  private func navigation(for press: UIPress) -> String? {
    guard let key = press.key, key.modifierFlags.intersection([.alternate, .command, .control]).isEmpty else { return nil }
    let shifted = key.modifierFlags.contains(.shift)
    if shifted && key.keyCode != .keyboardR { return nil }
    switch key.keyCode {
    case .keyboardUpArrow: return "previous"
    case .keyboardDownArrow: return "next"
    case .keyboardHome: return "first"
    case .keyboardEnd: return "last"
    case .keyboardReturnOrEnter, .keypadEnter: return "select"
    case .keyboardE: return "edit"
    case .keyboardR: return shifted ? "related-last" : "related-first"
    case .keyboardEscape: return "close"
    default: return nil
    }
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    guard active else { super.pressesBegan(presses, with: event); return }
    let unhandled = Set(presses.filter { press in
      guard let command = navigation(for: press) else { return true }
      onNavigationKey(["command": command])
      return false
    })
    if !unhandled.isEmpty { super.pressesBegan(unhandled, with: event) }
  }

  override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let unhandled = active ? Set(presses.filter { navigation(for: $0) == nil }) : presses
    if !unhandled.isEmpty { super.pressesEnded(unhandled, with: event) }
  }
}
