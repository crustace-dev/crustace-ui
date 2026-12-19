import { openNative, type HostPointer, type Native } from "./native"

export type Color = string
export type Align = "start" | "center" | "end" | "stretch" | "baseline"
export type Justify = "start" | "center" | "end" | "between" | "around" | "evenly"

/** Layout and visual properties shared by every element. `null` clears a property. */
export interface ViewProps {
  w?: number | null
  h?: number | null
  wFull?: boolean
  hFull?: boolean
  grow?: number | null
  pad?: number | null
  px?: number | null
  py?: number | null
  gap?: number | null
  alignItems?: Align | null
  justify?: Justify | null
  fill?: Color | null
  radius?: number | null
  borderWidth?: number | null
  borderColor?: Color | null
  opacity?: number | null
  label?: string | null
  testId?: string | null
}

export interface TextProps extends ViewProps {
  fontSize?: number | null
  fontWeight?: number | null
  color?: Color | null
  textAlign?: "start" | "center" | "end" | null
}

export interface PressableProps extends ViewProps {
  onPress?: () => void
  disabled?: boolean
}

type Kind = "box" | "row" | "col" | "text"
type Wire = Record<string, unknown>

const encoder = new TextEncoder()

/** camelCase on the TypeScript side, snake_case on the wire. */
function toWire(props: object): Wire {
  const wire: Wire = {}
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || typeof value === "function") continue
    wire[name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = value
  }
  return wire
}

/** A handle to an element that lives in the native tree. JavaScript holds only its id. */
export class Element {
  #alive = true
  onPress?: () => void

  /** @internal */
  constructor(
    readonly window: Window,
    readonly id: number,
    readonly kind: Kind,
  ) {}

  get alive() {
    return this.#alive
  }

  #guard() {
    if (!this.#alive) throw new Error(`element ${this.id} was removed`)
  }

  set(props: ViewProps & TextProps & PressableProps): this {
    this.#guard()
    if ("onPress" in props) this.onPress = props.onPress
    const patch = toWire(props)
    if ("onPress" in props) patch.on_press = props.onPress !== undefined
    if (Object.keys(patch).length > 0) this.window.push({ op: "patch_props", id: this.id, patch })
    return this
  }

  setText(text: string): this {
    this.#guard()
    this.window.push({ op: "set_text", id: this.id, text })
    return this
  }

  append(...children: Element[]): this {
    this.#guard()
    for (const child of children) this.window.push({ op: "insert_child", parent: this.id, child: child.id })
    return this
  }

  insert(child: Element, index: number): this {
    this.#guard()
    this.window.push({ op: "insert_child", parent: this.id, child: child.id, index })
    return this
  }

  /** Removes this element and its subtree. Later use of the handle throws. */
  remove(): void {
    this.#guard()
    this.window.push({ op: "remove", id: this.id, recursive: true })
    this.window.forget(this)
    this.#alive = false
  }

  /** Last presented rectangle, or `undefined` before the first layout. */
  rect(): { x: number; y: number; w: number; h: number } | undefined {
    this.#guard()
    return this.window.rectOf(this.id)
  }
}

export interface WindowOptions {
  width: number
  height: number
  scale?: number
}

/**
 * One retained tree. Mutations are queued and cross into native code as a single batch: at the
 * next microtask, or on `flush()` / `frame()`.
 */
export class Window {
  static #shared: Native | undefined
  #host: HostPointer | null
  #native: Native
  #ops: Wire[] = []
  #scheduled = false
  #nextId = 1
  #elements = new Map<number, Element>()
  /** Number of batches sent to native code. */
  batches = 0

  constructor(options: WindowOptions) {
    this.#native = Window.#shared ??= openNative()
    this.#host = this.#native.crustace_host_new(options.width, options.height, options.scale ?? 1) as HostPointer | null
    if (this.#host === null) throw new RangeError("invalid window size or scale")
  }

  #live(): HostPointer {
    if (this.#host === null) throw new Error("window is closed")
    return this.#host
  }

  #create(kind: Kind, props: object, extra: Wire = {}): Element {
    const element = new Element(this, this.#nextId++, kind)
    this.#elements.set(element.id, element)
    this.push({ op: "create", id: element.id, kind, props: { ...toWire(props), ...extra } })
    return element
  }

  view(props: ViewProps & { direction?: "row" | "col" } = {}): Element {
    const { direction, ...rest } = props
    return this.#create(direction ?? "box", rest)
  }

  text(text: string, props: TextProps = {}): Element {
    return this.#create("text", props, { text })
  }

  pressable(props: PressableProps = {}): Element {
    const element = this.#create("box", props, { on_press: true, role: "button", focusable: true })
    element.onPress = props.onPress
    return element
  }

  image(): never {
    throw new Error("image is not available: the engine's embedding API has no image node")
  }

  setRoot(element: Element | null): void {
    this.push({ op: "set_root", id: element?.id ?? null })
  }

  /** @internal */
  push(op: Wire): void {
    this.#live()
    this.#ops.push(op)
    if (!this.#scheduled) {
      this.#scheduled = true
      queueMicrotask(() => this.flush())
    }
  }

  /** @internal */
  forget(element: Element): void {
    this.#elements.delete(element.id)
  }

  /** Sends every queued mutation to native code as one atomic batch. */
  flush(): void {
    this.#scheduled = false
    if (this.#ops.length === 0 || this.#host === null) return
    const ops = this.#ops
    this.#ops = []
    const bytes = encoder.encode(JSON.stringify({ cmd: "patch", ops }))
    this.batches++
    if (this.#native.crustace_dispatch(this.#host, bytes, bytes.byteLength) < 0) {
      throw new Error(`patch rejected: ${this.#native.crustace_last_error(this.#host)}`)
    }
  }

  /** Flushes, advances the native runtime by `dt` seconds and delivers events. */
  frame(dt = 1 / 60): boolean {
    this.flush()
    const animating = this.#native.crustace_frame(this.#live(), dt) === 1
    this.#deliver()
    return animating
  }

  #deliver(): void {
    const json = this.#native.crustace_take_events(this.#live())
    if (json === null) throw new Error(`events failed: ${this.#native.crustace_last_error(this.#live())}`)
    for (const event of JSON.parse(json.toString()) as { type: string; id?: number; message?: string }[]) {
      if (event.type === "error") throw new Error(`native error: ${event.message}`)
      if (event.type === "press" && event.id !== undefined) this.#elements.get(event.id)?.onPress?.()
    }
  }

  /** Test input: clicks the visible centre of an element and delivers the resulting events. */
  click(element: Element): void {
    this.flush()
    if (this.#native.crustace_click(this.#live(), element.id) < 0) {
      throw new Error(`cannot click element ${element.id}: ${this.#native.crustace_last_error(this.#live())}`)
    }
    this.frame()
  }

  /** @internal */
  rectOf(id: number) {
    const out = new Float32Array(4)
    if (this.#native.crustace_node_rect(this.#live(), id, out) !== 1) return undefined
    return { x: out[0]!, y: out[1]!, w: out[2]!, h: out[3]! }
  }

  /** Number of nodes in the native tree. */
  get nodeCount(): number {
    return this.#native.crustace_node_count(this.#live())
  }

  /** The accessibility tree as the engine exposes it to assistive technology. */
  accessibility(): unknown {
    const json = this.#native.crustace_accessibility_json(this.#live())
    if (json === null) throw new Error("accessibility tree unavailable")
    return JSON.parse(json.toString())
  }

  close(): void {
    if (this.#host === null) return
    this.#native.crustace_host_free(this.#host)
    this.#host = null
    this.#ops = []
    this.#elements.clear()
  }
}
