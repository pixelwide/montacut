import CoreGraphics
import Foundation
let a = CommandLine.arguments
let x1 = Double(a[1])!, y1 = Double(a[2])!, x2 = Double(a[3])!, y2 = Double(a[4])!
let steps = a.count > 5 ? Int(a[5])! : 40
let src = CGEventSource(stateID: .hidSystemState)
func post(_ type: CGEventType, _ x: Double, _ y: Double) {
  if let e = CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left) {
    e.post(tap: .cghidEventTap)
  }
}
post(.mouseMoved, x1, y1); usleep(200000)
post(.leftMouseDown, x1, y1); usleep(250000)
for i in 1...steps {
  let t = Double(i) / Double(steps)
  post(.leftMouseDragged, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)
  usleep(25000)
}
usleep(500000)
post(.leftMouseUp, x2, y2)
print("global drag posted \(x1),\(y1) -> \(x2),\(y2) steps=\(steps)")
