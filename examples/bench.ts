// Rough numbers for the feasibility prototype. Not a benchmark suite.
import { Window } from "crustace"

const t0 = Bun.nanoseconds()
const win = new Window({ width: 1280, height: 800 })
const root = win.view({ direction: "col", wFull: true, hFull: true })
win.setRoot(root)
win.frame()
const firstFrame = (Bun.nanoseconds() - t0) / 1e6

const ROWS = 1000
const labels = []
const t1 = Bun.nanoseconds()
for (let i = 0; i < ROWS; i++) {
  const row = win.view({ direction: "row", gap: 8, px: 8, py: 2 })
  const label = win.text(`Row ${i}`, { color: "#ffffff" })
  row.append(label, win.pressable({ w: 40, h: 16, fill: "#3b82f6" }))
  root.append(row)
  labels.push(label)
}
win.frame()
const build = (Bun.nanoseconds() - t1) / 1e6

const samples: number[] = []
for (let i = 0; i < 200; i++) {
  const t = Bun.nanoseconds()
  labels[i % ROWS]!.setText(`Row ${i} updated`)
  win.frame()
  samples.push((Bun.nanoseconds() - t) / 1e6)
}
samples.sort((a, b) => a - b)

console.log(JSON.stringify({
  loadAndFirstFrameMs: +firstFrame.toFixed(2),
  nodes: win.nodeCount,
  build1000RowsMs: +build.toFixed(2),
  singleTextUpdateMs: { p50: +samples[100]!.toFixed(3), p95: +samples[190]!.toFixed(3) },
  rssMb: +(process.memoryUsage.rss() / 1048576).toFixed(1),
}, null, 2))
win.close()
