// A counter driven entirely from TypeScript. There is no window yet: the tree is laid out by the
// native engine without a display, and input is injected the way a test would.
import { Window } from "crustace"

const win = new Window({ width: 400, height: 300 })
let count = 0

const label = win.text("Count: 0", { fontSize: 24, color: "#ffffff" })
const button = win.pressable({
  px: 14,
  py: 8,
  radius: 8,
  fill: "#3b82f6",
  label: "Increment",
  onPress: () => label.setText(`Count: ${++count}`),
})
button.append(win.text("+1", { color: "#ffffff" }))

const root = win.view({ direction: "col", wFull: true, hFull: true, gap: 12, alignItems: "center", justify: "center", fill: "#111827" })
root.append(label, button)
win.setRoot(root)

win.frame()
console.log("button at", button.rect())
for (let i = 0; i < 3; i++) win.click(button)
win.frame()
console.log("count after three native presses:", count)
console.log("batches sent to native code:", win.batches)
win.close()
