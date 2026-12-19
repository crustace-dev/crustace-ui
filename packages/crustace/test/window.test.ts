import { afterEach, expect, test } from "bun:test"
import { Window } from "../src/index"

let win: Window | undefined
afterEach(() => {
  win?.close()
  win = undefined
})

function counter(w: Window) {
  let count = 0
  const label = w.text("Count: 0", { fontSize: 24, color: "#ffffff" })
  const button = w.pressable({
    px: 14,
    py: 8,
    radius: 8,
    fill: "#3b82f6",
    label: "Increment",
    onPress: () => label.setText(`Count: ${++count}`),
  })
  button.append(w.text("+1", { color: "#ffffff" }))
  const root = w.view({ direction: "col", wFull: true, hFull: true, gap: 12, alignItems: "center", justify: "center", fill: "#111827" })
  root.append(label, button)
  w.setRoot(root)
  return { root, label, button, count: () => count }
}

test("a tree built from TypeScript is laid out natively", () => {
  win = new Window({ width: 400, height: 300 })
  const { root, label, button } = counter(win)
  win.frame()

  expect(win.nodeCount).toBe(4)
  expect(root.rect()).toEqual({ x: 0, y: 0, w: 400, h: 300 })
  const l = label.rect()!
  const b = button.rect()!
  // Centred column: the label sits above the button, 12 points apart.
  expect(b.y - (l.y + l.h)).toBeCloseTo(12, 3)
  expect(l.x + l.w / 2).toBeCloseTo(200, 0)
})

test("mutations cross into native code as one batch", () => {
  win = new Window({ width: 400, height: 300 })
  counter(win)
  expect(win.batches).toBe(0)
  win.flush()
  expect(win.batches).toBe(1)
})

test("queued mutations flush on the next microtask", async () => {
  win = new Window({ width: 400, height: 300 })
  counter(win)
  await Promise.resolve()
  expect(win.batches).toBe(1)
  expect(win.nodeCount).toBe(4)
})

test("a native press reaches the TypeScript handler and its update is applied", () => {
  win = new Window({ width: 400, height: 300 })
  const { label, button, count } = counter(win)
  win.frame()
  const before = label.rect()!

  win.click(button)
  win.click(button)
  win.frame()

  expect(count()).toBe(2)
  expect(JSON.stringify(win.accessibility())).toContain("Count: 2")
  // The new text was shaped and laid out again: its width changed and it is still centred.
  const after = label.rect()!
  expect(after.w).not.toBe(before.w)
  expect(after.x + after.w / 2).toBeCloseTo(200, 0)
})

test("the accessibility tree exposes the button role and label", () => {
  win = new Window({ width: 400, height: 300 })
  counter(win)
  win.frame()
  const tree = JSON.stringify(win.accessibility())
  expect(tree).toContain("Increment")
  expect(tree.toLowerCase()).toContain("button")
})

test("removing an element removes its subtree and invalidates the handle", () => {
  win = new Window({ width: 400, height: 300 })
  const { button } = counter(win)
  win.frame()
  button.remove()
  win.frame()
  expect(win.nodeCount).toBe(2)
  expect(() => button.setText("x")).toThrow("was removed")
})

test("an invalid patch is rejected with the native error", () => {
  win = new Window({ width: 400, height: 300 })
  win.view({ fill: "not-a-colour" })
  expect(() => win!.flush()).toThrow("patch rejected")
})

test("image is reported as unavailable", () => {
  win = new Window({ width: 400, height: 300 })
  expect(() => win!.image()).toThrow("no image node")
})

test("an invalid window size is rejected", () => {
  expect(() => new Window({ width: 0, height: 300 })).toThrow(RangeError)
})
