<script setup lang="ts">
import { t } from '../../i18n'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{ src: string; name: string }>()

type Tool = 'pointer' | 'select' | 'blur' | 'draw' | 'line' | 'text' | 'pan'
type Shape = 'rect' | 'round' | 'ellipse'
type HandleId = 'nw' | 'n' | 'ne' | 'sw' | 's' | 'se'
interface Point { x: number; y: number }
interface Rect { x: number; y: number; w: number; h: number }
type EditObject =
  | { id: string; type: 'blur'; x: number; y: number; w: number; h: number; radius: number; shape: Shape }
  | { id: string; type: 'draw'; points: Point[]; color: string; width: number }
  | { id: string; type: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
  | { id: string; type: 'text'; x: number; y: number; text: string; color: string; size: number }

const stageRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const loading = ref(true)
const error = ref('')
const toast = ref('')
const tool = ref<Tool>('pointer')
const color = ref('#ff4d4f')
const strokeWidth = ref(4)
const fontSize = ref(24)
const blurRadius = ref(8)
const shape = ref<Shape>('rect')
const showStroke = ref(true)
const showFill = ref(true)
const strokeColor = ref('#6aa4ff')
const fillColor = ref('#6aa4ff')
const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const selection = ref<Rect | null>(null)
const objects = ref<EditObject[]>([])
const selectedIds = ref<string[]>([])
const history = ref<string[]>([])
const historyIndex = ref(-1)
const textEditor = ref<{ id?: string; sx: number; sy: number; ix: number; iy: number; value: string } | null>(null)
const spaceDown = ref(false)

const canUndo = computed(() => historyIndex.value > 0)
const canRedo = computed(() => historyIndex.value >= 0 && historyIndex.value < history.value.length - 1)
const selectedObjects = computed(() => objects.value.filter((o) => selectedIds.value.includes(o.id)))
const showProps = computed(() => ['blur', 'draw', 'line', 'text'].includes(tool.value))
const showBoxProps = computed(() => tool.value === 'select' || tool.value === 'blur')

const HANDLES: Array<{ id: HandleId; fx: number; fy: number }> = [
  { id: 'nw', fx: 0, fy: 0 },
  { id: 'n', fx: 0.5, fy: 0 },
  { id: 'ne', fx: 1, fy: 0 },
  { id: 'sw', fx: 0, fy: 1 },
  { id: 's', fx: 0.5, fy: 1 },
  { id: 'se', fx: 1, fy: 1 }
]

/** 当前正在显示的选区（普通框选 / 模糊创建完成后自动选中的模糊区域） */
const activeBox = computed<Rect | null>(() => {
  if (selection.value && selection.value.w > 2 && selection.value.h > 2) return selection.value
  if (draft && draft.type === 'blur' && draft.w > 2 && draft.h > 2) {
    return { x: draft.x, y: draft.y, w: draft.w, h: draft.h }
  }
  return null
})

function boxStyle(rect: Rect, stroke: string, dash = false): Record<string, string> {
  const radius = shape.value === 'ellipse'
    ? '50%'
    : shape.value === 'round'
      ? `${Math.min(16, rect.w * 0.18, rect.h * 0.18)}px`
      : '0'
  return {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.w}px`,
    height: `${rect.h}px`,
    borderRadius: radius,
    border: showStroke.value ? `${dash ? '1.5px dashed' : '1.5px solid'} ${stroke}` : 'none',
    // 外框与填充均为 100% 不透明
    background: showFill.value ? fillColor.value : 'transparent'
  }
}

const TOOLS: Array<{ id: Tool; label: string; icon: string }> = [
  { id: 'pointer', label: t('desktop.editorPointer'), icon: 'M5 3l14 9-6.5 1.4L9.5 20 5 3Z' },
  { id: 'select', label: t('desktop.editorSelect'), icon: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4' },
  { id: 'blur', label: t('desktop.editorBlur'), icon: 'M4 12a8 8 0 0 1 16 0M4 12h16M8 16h8' },
  { id: 'draw', label: t('desktop.editorDraw'), icon: 'M4 19l4-1 11-11-3-3L5 15l-1 4Z' },
  { id: 'line', label: t('desktop.editorLine'), icon: 'M4 20 20 4M4 4h5M4 4v5M20 20h-5M20 20v-5' },
  { id: 'text', label: t('desktop.editorText'), icon: 'M5 6h14M12 6v13M9 19h6' },
  { id: 'pan', label: t('desktop.editorPan'), icon: 'M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5' }
]

let baseImage: HTMLImageElement | null = null
let dragging: 'none' | 'pan' | 'select' | 'blur' | 'draw' | 'line' | 'move' | 'resize' | 'move-box' = 'none'
let startPt: Point = { x: 0, y: 0 }
let panStart = { x: 0, y: 0, ox: 0, oy: 0 }
let draft: EditObject | null = null
let moveStart: Point = { x: 0, y: 0 }
let moveOrigins = new Map<string, EditObject>()
let resizeHandle: HandleId = 'se'
let boxStart: Point = { x: 0, y: 0 }
let boxOrig: Rect | null = null
let boxBlurOrig: EditObject | null = null
let toastTimer: number | undefined

function showToast(msg: string): void {
  toast.value = msg
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { toast.value = '' }, 2400)
}

function ctx(): CanvasRenderingContext2D | null {
  return canvasRef.value?.getContext('2d') ?? null
}

function toImageCoords(e: PointerEvent): Point {
  const canvas = canvasRef.value
  if (!canvas) return { x: 0, y: 0 }
  const rect = canvas.getBoundingClientRect()
  return {
    x: (e.clientX - rect.left) * (canvas.width / (rect.width || 1)),
    y: (e.clientY - rect.top) * (canvas.height / (rect.height || 1))
  }
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function commit(): void {
  const snap = JSON.stringify(objects.value)
  if (snap === history.value[historyIndex.value]) return
  const next = [...history.value.slice(0, historyIndex.value + 1), snap]
  if (next.length > 30) next.shift()
  history.value = next
  historyIndex.value = next.length - 1
}

function applyHistory(index: number): void {
  objects.value = JSON.parse(history.value[index]) as EditObject[]
  historyIndex.value = index
  selectedIds.value = []
  selection.value = null
  render()
}

function undo(): void {
  if (canUndo.value) applyHistory(historyIndex.value - 1)
}
function redo(): void {
  if (canRedo.value) applyHistory(historyIndex.value + 1)
}
function clearEdits(): void {
  if (!history.value.length) return
  applyHistory(0)
  showToast(t('desktop.restoredOriginal'))
}

function traceShape(c: CanvasRenderingContext2D, s: Shape, x: number, y: number, w: number, h: number): void {
  if (s === 'ellipse') {
    c.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2)
  } else if (s === 'round') {
    const r = Math.min(16, w * 0.18, h * 0.18)
    c.roundRect(x, y, w, h, Math.max(0, r))
  } else {
    c.rect(x, y, w, h)
  }
}

function drawObject(c: CanvasRenderingContext2D, obj: EditObject): void {
  const canvas = canvasRef.value
  if (!canvas) return
  if (obj.type === 'blur') {
    const pad = obj.radius * 3
    const sx = Math.max(0, Math.floor(obj.x - pad))
    const sy = Math.max(0, Math.floor(obj.y - pad))
    const sw = Math.min(canvas.width - sx, Math.ceil(obj.w + pad * 2))
    const sh = Math.min(canvas.height - sy, Math.ceil(obj.h + pad * 2))
    if (sw <= 0 || sh <= 0) return
    const off = document.createElement('canvas')
    off.width = sw
    off.height = sh
    const oc = off.getContext('2d')
    if (!oc) return
    oc.filter = `blur(${obj.radius}px)`
    oc.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
    c.save()
    c.beginPath()
    traceShape(c, obj.shape ?? 'rect', obj.x, obj.y, obj.w, obj.h)
    c.clip()
    c.drawImage(off, sx, sy)
    c.restore()
    return
  }
  if (obj.type === 'draw') {
    if (obj.points.length < 1) return
    c.save()
    c.strokeStyle = obj.color
    c.lineWidth = obj.width
    c.lineCap = 'round'
    c.lineJoin = 'round'
    c.beginPath()
    c.moveTo(obj.points[0].x, obj.points[0].y)
    for (let i = 1; i < obj.points.length; i += 1) c.lineTo(obj.points[i].x, obj.points[i].y)
    if (obj.points.length === 1) c.lineTo(obj.points[0].x + 0.01, obj.points[0].y + 0.01)
    c.stroke()
    c.restore()
    return
  }
  if (obj.type === 'line') {
    c.save()
    c.strokeStyle = obj.color
    c.lineWidth = obj.width
    c.lineCap = 'round'
    c.beginPath()
    c.moveTo(obj.x1, obj.y1)
    c.lineTo(obj.x2, obj.y2)
    c.stroke()
    c.restore()
    return
  }
  if (obj.type === 'text') {
    c.save()
    c.font = `600 ${obj.size}px "Microsoft YaHei", sans-serif`
    c.fillStyle = obj.color
    c.textBaseline = 'top'
    c.fillText(obj.text, obj.x, obj.y)
    c.restore()
  }
}

function render(): void {
  const canvas = canvasRef.value
  const c = ctx()
  if (!canvas || !c || !baseImage) return
  c.clearRect(0, 0, canvas.width, canvas.height)
  c.drawImage(baseImage, 0, 0)
  for (const obj of objects.value) drawObject(c, obj)
  if (draft) drawObject(c, draft)
}

function boundsOf(obj: EditObject): Rect {
  if (obj.type === 'blur') return { x: obj.x, y: obj.y, w: obj.w, h: obj.h }
  if (obj.type === 'line') {
    const pad = obj.width / 2 + 3
    return {
      x: Math.min(obj.x1, obj.x2) - pad,
      y: Math.min(obj.y1, obj.y2) - pad,
      w: Math.abs(obj.x2 - obj.x1) + pad * 2,
      h: Math.abs(obj.y2 - obj.y1) + pad * 2
    }
  }
  if (obj.type === 'text') {
    const c = ctx()
    let width = obj.text.length * obj.size * 0.65
    if (c) {
      c.save()
      c.font = `600 ${obj.size}px "Microsoft YaHei", sans-serif`
      width = c.measureText(obj.text).width
      c.restore()
    }
    return { x: obj.x - 3, y: obj.y - 3, w: width + 6, h: obj.size * 1.4 + 6 }
  }
  const pad = obj.width / 2 + 3
  const xs = obj.points.map((p) => p.x)
  const ys = obj.points.map((p) => p.y)
  const x = Math.min(...xs) - pad
  const y = Math.min(...ys) - pad
  return { x, y, w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad }
}

function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}
function pointInRect(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
}

function hitTest(p: Point): EditObject | null {
  for (let i = objects.value.length - 1; i >= 0; i -= 1) {
    if (pointInRect(p, boundsOf(objects.value[i]))) return objects.value[i]
  }
  return null
}

function translateObject(obj: EditObject, dx: number, dy: number): void {
  if (obj.type === 'draw') {
    for (const p of obj.points) { p.x += dx; p.y += dy }
  } else if (obj.type === 'line') {
    obj.x1 += dx; obj.y1 += dy; obj.x2 += dx; obj.y2 += dy
  } else {
    obj.x += dx; obj.y += dy
  }
}

function deleteSelected(): void {
  if (!selectedIds.value.length) return
  objects.value = objects.value.filter((o) => !selectedIds.value.includes(o.id))
  selectedIds.value = []
  commit()
  render()
  showToast(t('desktop.deletedSelection'))
}

function blurSelection(): void {
  const sel = selection.value
  if (!sel || sel.w < 2 || sel.h < 2) return
  const obj: EditObject = {
    id: uid(), type: 'blur',
    x: sel.x, y: sel.y, w: sel.w, h: sel.h,
    radius: blurRadius.value, shape: shape.value
  }
  objects.value.push(obj)
  // 创建完成后自动选中该模糊区域，保留 6 个控制点便于继续调整
  selectedIds.value = [obj.id]
  selection.value = { ...sel }
  commit()
  render()
  showToast(t('desktop.blurredSelection'))
}

function handleDown(e: PointerEvent, id: HandleId): void {
  e.stopPropagation()
  e.preventDefault()
  if (!activeBox.value) return
  dragging = 'resize'
  resizeHandle = id
  boxStart = toImageCoords(e)
  boxOrig = { ...activeBox.value }
  const single = selectedIds.value.length === 1 ? objects.value.find((o) => o.id === selectedIds.value[0]) : null
  boxBlurOrig = single?.type === 'blur' ? JSON.parse(JSON.stringify(single)) as EditObject : null
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function moveBoxDown(e: PointerEvent): void {
  e.stopPropagation()
  if (!activeBox.value) return
  dragging = 'move-box'
  boxStart = toImageCoords(e)
  boxOrig = { ...activeBox.value }
  const single = selectedIds.value.length === 1 ? objects.value.find((o) => o.id === selectedIds.value[0]) : null
  boxBlurOrig = single?.type === 'blur' ? JSON.parse(JSON.stringify(single)) as EditObject : null
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function setScale(next: number): void {
  scale.value = Math.min(4, Math.max(0.05, Math.round(next * 100) / 100))
}

function fitToWindow(): void {
  const canvas = canvasRef.value
  const stage = stageRef.value
  if (!canvas || !stage) return
  const s = Math.min((stage.clientWidth - 48) / canvas.width, (stage.clientHeight - 48) / canvas.height, 1)
  scale.value = Math.max(0.05, Math.round(s * 100) / 100)
  offsetX.value = 0
  offsetY.value = 0
}

function onPointerDown(e: PointerEvent): void {
  if (e.button === 1 || spaceDown.value || tool.value === 'pan') {
    dragging = 'pan'
    panStart = { x: e.clientX, y: e.clientY, ox: offsetX.value, oy: offsetY.value }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    return
  }
  if (e.button !== 0) return
  const pt = toImageCoords(e)
  startPt = pt

  // 已有活动方框时，点击框内直接拖动整个框（含已选中的模糊区域）
  if (activeBox.value && pointInRect(pt, activeBox.value)) {
    moveBoxDown(e)
    return
  }

  if (tool.value === 'pointer') {
    const hit = hitTest(pt)
    if (hit) {
      selectedIds.value = [hit.id]
      selection.value = null
      dragging = 'move'
      moveStart = pt
      moveOrigins = new Map(objects.value.map((o) => [o.id, JSON.parse(JSON.stringify(o)) as EditObject]))
    } else {
      selectedIds.value = []
      selection.value = null
    }
    return
  }

  if (tool.value === 'select') {
    dragging = 'select'
    selection.value = { x: pt.x, y: pt.y, w: 0, h: 0 }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    return
  }

  if (tool.value === 'text') {
    const stage = stageRef.value
    if (!stage) return
    const r = stage.getBoundingClientRect()
    textEditor.value = { sx: e.clientX - r.left, sy: e.clientY - r.top, ix: pt.x, iy: pt.y, value: '' }
    return
  }

  selectedIds.value = []
  if (tool.value === 'blur') {
    dragging = 'blur'
    draft = { id: uid(), type: 'blur', x: pt.x, y: pt.y, w: 0, h: 0, radius: blurRadius.value, shape: shape.value }
  } else if (tool.value === 'draw') {
    dragging = 'draw'
    draft = { id: uid(), type: 'draw', points: [pt], color: color.value, width: strokeWidth.value }
  } else if (tool.value === 'line') {
    dragging = 'line'
    draft = { id: uid(), type: 'line', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color: color.value, width: strokeWidth.value }
  }
  if (draft) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent): void {
  if (dragging === 'pan') {
    offsetX.value = panStart.ox + (e.clientX - panStart.x)
    offsetY.value = panStart.oy + (e.clientY - panStart.y)
    return
  }
  if (dragging === 'none') return
  const pt = toImageCoords(e)
  const canvas = canvasRef.value

  if ((dragging === 'resize' || dragging === 'move-box') && boxOrig && canvas) {
    const dx = pt.x - boxStart.x
    const dy = pt.y - boxStart.y
    let r: Rect
    if (dragging === 'move-box') {
      r = {
        x: Math.max(0, Math.min(canvas.width - boxOrig.w, boxOrig.x + dx)),
        y: Math.max(0, Math.min(canvas.height - boxOrig.h, boxOrig.y + dy)),
        w: boxOrig.w,
        h: boxOrig.h
      }
    } else {
      let { x, y, w, h } = boxOrig
      if (resizeHandle.includes('w')) { x += dx; w -= dx }
      if (resizeHandle.includes('e')) { w += dx }
      if (resizeHandle.includes('n')) { y += dy; h -= dy }
      if (resizeHandle.includes('s')) { h += dy }
      x = Math.max(0, Math.min(canvas.width - 6, x))
      y = Math.max(0, Math.min(canvas.height - 6, y))
      w = Math.max(6, Math.min(canvas.width - x, w))
      h = Math.max(6, Math.min(canvas.height - y, h))
      r = { x, y, w, h }
    }
    selection.value = r
    const blurId = boxBlurOrig?.type === 'blur' ? boxBlurOrig.id : null
    if (blurId) {
      const target = objects.value.find((o) => o.id === blurId)
      if (target?.type === 'blur') {
        target.x = r.x; target.y = r.y; target.w = r.w; target.h = r.h
        render()
      }
    }
    return
  }

  if (dragging === 'move') {
    const dx = pt.x - moveStart.x
    const dy = pt.y - moveStart.y
    objects.value = objects.value.map((o) => {
      if (!selectedIds.value.includes(o.id)) return o
      const orig = moveOrigins.get(o.id)
      if (!orig) return o
      const copy = JSON.parse(JSON.stringify(orig)) as EditObject
      translateObject(copy, dx, dy)
      return copy
    })
    render()
    return
  }

  if (dragging === 'draw' && draft?.type === 'draw') {
    draft.points.push(pt)
    render()
    return
  }
  if (dragging === 'line' && draft?.type === 'line') {
    draft.x2 = pt.x
    draft.y2 = pt.y
    render()
    return
  }
  if (!canvas) return
  const x = Math.max(0, Math.min(canvas.width, Math.min(startPt.x, pt.x)))
  const y = Math.max(0, Math.min(canvas.height, Math.min(startPt.y, pt.y)))
  const w = Math.max(0, Math.min(canvas.width, Math.max(startPt.x, pt.x)) - x)
  const h = Math.max(0, Math.min(canvas.height, Math.max(startPt.y, pt.y)) - y)
  if (dragging === 'select') {
    selection.value = { x, y, w, h }
  } else if (dragging === 'blur' && draft?.type === 'blur') {
    draft.x = x; draft.y = y; draft.w = w; draft.h = h
    render()
  }
}

function onPointerUp(): void {
  if (dragging === 'move' || dragging === 'resize' || dragging === 'move-box') {
    commit()
  } else if (dragging === 'select' && selection.value) {
    const sel = selection.value
    if (sel.w > 3 && sel.h > 3) {
      selectedIds.value = objects.value
        .filter((o) => rectsIntersect(boundsOf(o), sel))
        .map((o) => o.id)
    } else {
      selectedIds.value = []
      selection.value = null
    }
  } else if (dragging === 'blur' && draft?.type === 'blur') {
    if (draft.w > 2 && draft.h > 2) {
      const created = draft
      objects.value.push(created)
      selection.value = { x: created.x, y: created.y, w: created.w, h: created.h }
      selectedIds.value = [created.id]
      commit()
    }
    draft = null
    render()
  } else if ((dragging === 'draw' || dragging === 'line') && draft) {
    objects.value.push(draft)
    draft = null
    commit()
    render()
  }
  dragging = 'none'
}

function onDoubleClick(e: MouseEvent): void {
  if (tool.value !== 'pointer') return
  const canvas = canvasRef.value
  const stage = stageRef.value
  if (!canvas || !stage) return
  const rect = canvas.getBoundingClientRect()
  const pt = { x: (e.clientX - rect.left) * (canvas.width / rect.width), y: (e.clientY - rect.top) * (canvas.height / rect.height) }
  const hit = hitTest(pt)
  if (hit?.type === 'text') {
    const sr = stage.getBoundingClientRect()
    textEditor.value = { id: hit.id, sx: e.clientX - sr.left, sy: e.clientY - sr.top, ix: hit.x, iy: hit.y, value: hit.text }
  }
}

function commitText(): void {
  const input = textEditor.value
  const value = input?.value.trim()
  if (!input || !value) {
    textEditor.value = null
    return
  }
  if (input.id) {
    const obj = objects.value.find((o) => o.id === input.id)
    if (obj?.type === 'text') obj.text = value
  } else {
    objects.value.push({ id: uid(), type: 'text', x: input.ix, y: input.iy, text: value, color: color.value, size: fontSize.value })
  }
  textEditor.value = null
  commit()
  render()
}

function onWheel(e: WheelEvent): void {
  e.preventDefault()
  setScale(scale.value * (e.deltaY < 0 ? 1.1 : 0.9))
}

function onKeydown(e: KeyboardEvent): void {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if (e.code === 'Space') {
    e.preventDefault()
    spaceDown.value = true
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.value.length) {
    e.preventDefault()
    deleteSelected()
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    if (e.shiftKey) redo()
    else undo()
  }
}

function onKeyup(e: KeyboardEvent): void {
  if (e.code === 'Space') spaceDown.value = false
}

async function downloadEdited(): Promise<void> {
  const canvas = canvasRef.value
  if (!canvas) return
  await window.modernChat.downloadOpen({ dataUrl: canvas.toDataURL('image/png'), name: props.name })
  showToast(t('desktop.copiedAndDownload'))
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(t('desktop.imageLoadFailed')))
    img.src = src
  })
}

async function init(): Promise<void> {
  loading.value = true
  error.value = ''
  await nextTick()
  try {
    const fullUrl = props.src.startsWith('/') ? 'https://newchat.modern-chat.top' + props.src : props.src
    let dataUrl = await window.modernChat.mediaFetchImage(fullUrl)
    if (!dataUrl) dataUrl = fullUrl
    baseImage = await loadImage(dataUrl)
    const canvas = canvasRef.value
    const c = ctx()
    if (!canvas || !c) throw new Error(t('desktop.canvasNotReady'))
    canvas.width = baseImage.naturalWidth
    canvas.height = baseImage.naturalHeight
    history.value = ['[]']
    historyIndex.value = 0
    objects.value = []
    render()
    fitToWindow()
  } catch {
    error.value = t('desktop.imageLoadFailed')
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  void init()
})

onUnmounted(() => {
  window.clearTimeout(toastTimer)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
})
</script>

<template>
  <div class="ieditor">
    <div class="toolbar">
      <div class="toolbar__group">
        <button
          v-for="t in TOOLS"
          :key="t.id"
          type="button"
          class="tool tool--icon"
          :class="{ 'is-active': tool === t.id }"
          :title="t.label"
          :aria-label="t.label"
          @click="tool = t.id; selection = null; selectedIds = []"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path :d="t.icon" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      </div>

      <div class="toolbar__sep" />

      <div v-if="showBoxProps" class="toolbar__group toolbar__group--props">
        <button type="button" class="tool tool--icon" :class="{ 'is-active': shape === 'rect' }" :title="t('desktop.shapeRect')" @click="shape = 'rect'">
          <svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="14" rx="1" stroke="currentColor" stroke-width="1.6" /></svg>
        </button>
        <button type="button" class="tool tool--icon" :class="{ 'is-active': shape === 'round' }" :title="t('desktop.shapeRound')" @click="shape = 'round'">
          <svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="14" rx="5" stroke="currentColor" stroke-width="1.6" /></svg>
        </button>
        <button type="button" class="tool tool--icon" :class="{ 'is-active': shape === 'ellipse' }" :title="t('desktop.shapeEllipse')" @click="shape = 'ellipse'">
          <svg viewBox="0 0 24 24" fill="none"><ellipse cx="12" cy="12" rx="8" ry="7" stroke="currentColor" stroke-width="1.6" /></svg>
        </button>
        <div class="toolbar__sep" />
        <button type="button" class="tool tool--text" :class="{ 'is-active': showStroke }" :title="t('desktop.stroke')" @click="showStroke = !showStroke">
          {{ t('desktop.stroke') }}
        </button>
        <label v-if="showStroke" class="prop" :title="t('desktop.strokeColor')">
          <input v-model="strokeColor" type="color" />
        </label>
        <button type="button" class="tool tool--text" :class="{ 'is-active': showFill }" :title="t('desktop.fill')" @click="showFill = !showFill">
          {{ t('desktop.fill') }}
        </button>
        <label v-if="showFill" class="prop" :title="t('desktop.fillColor')">
          <input v-model="fillColor" type="color" />
        </label>
        <div class="toolbar__sep" />
      </div>

      <div v-if="showProps" class="toolbar__group toolbar__group--props">
        <label class="prop" :title="t('desktop.color')">
          <input v-model="color" type="color" />
        </label>
        <label class="prop" :title="t('desktop.thickness')">
          <input v-model.number="strokeWidth" type="number" min="1" max="40" />
        </label>
        <label v-if="tool === 'text'" class="prop" :title="t('desktop.fontSize')">
          <input v-model.number="fontSize" type="number" min="10" max="96" />
        </label>
        <label v-if="tool === 'blur' || tool === 'select'" class="prop" :title="t('desktop.blurStrength')">
          <input v-model.number="blurRadius" type="number" min="2" max="30" />
        </label>
      </div>

      <button v-if="tool === 'select' && selection && selection.w > 2" type="button" class="tool tool--blur" :title="t('desktop.blurSelectionTip')" @click="blurSelection">
        {{ t('desktop.blurSelection') }}
      </button>
      <button v-if="selectedIds.length" type="button" class="tool tool--del" :title="t('desktop.deleteSelected')" @click="deleteSelected">
        <svg viewBox="0 0 24 24" fill="none"><path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>

      <div class="toolbar__sep" />

      <div class="toolbar__group">
        <button type="button" class="tool tool--icon" :disabled="!canUndo" :title="t('desktop.undo')" @click="undo">
          <svg viewBox="0 0 24 24" fill="none"><path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button type="button" class="tool tool--icon" :disabled="!canRedo" :title="t('desktop.redo')" @click="redo">
          <svg viewBox="0 0 24 24" fill="none"><path d="m15 7 5 5-5 5M20 12H10a6 6 0 0 0 0 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button type="button" class="tool tool--icon" :title="t('desktop.resetOriginal')" @click="clearEdits">
          <svg viewBox="0 0 24 24" fill="none"><path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </div>

      <div class="toolbar__spacer" />

      <div class="toolbar__group">
        <button type="button" class="tool tool--icon" :title="t('desktop.zoomOut')" @click="setScale(scale - 0.1)">−</button>
        <span class="zoom">{{ Math.round(scale * 100) }}%</span>
        <button type="button" class="tool tool--icon" :title="t('desktop.zoomIn')" @click="setScale(scale + 0.1)">+</button>
        <button type="button" class="tool tool--text" @click="fitToWindow">{{ t('desktop.fit') }}</button>
        <button type="button" class="tool tool--text" @click="setScale(1)">100%</button>
      </div>

      <div class="toolbar__sep" />
      <button type="button" class="dl-icon" :title="t('desktop.downloadLocal')" @click="downloadEdited">
        <svg viewBox="0 0 24 24" fill="none"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 18h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </div>

    <div ref="stageRef" class="stage" @wheel="onWheel">
      <div class="stage__wrap" :style="{ transform: `translate(${offsetX}px, ${offsetY}px) scale(${scale})` }">
        <canvas
          ref="canvasRef"
          class="stage__canvas"
          :class="{ 'is-pan': spaceDown || tool === 'pan', 'is-pointer': tool === 'pointer' }"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @dblclick="onDoubleClick"
        />
        <!-- 框选 / 模糊创建边界：可切换矩形、圆角、椭圆与外框/填充 -->
        <div
          v-if="activeBox"
          class="stage__selection"
          :class="{ 'is-blur': draft?.type === 'blur' }"
          :style="boxStyle(activeBox, draft?.type === 'blur' ? '#4ade80' : strokeColor, draft?.type === 'blur')"
        >
          <button
            v-for="h in HANDLES"
            :key="h.id"
            type="button"
            class="stage__handle"
            :class="`stage__handle--${h.id}`"
            :style="{ left: h.fx * 100 + '%', top: h.fy * 100 + '%' }"
            @pointerdown="handleDown($event, h.id)"
          />
        </div>
        <div
          v-for="obj in selectedObjects"
          v-show="!activeBox"
          :key="obj.id"
          class="stage__selected"
          :style="(() => { const b = boundsOf(obj); return { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' } })()"
        />
      </div>

      <div v-if="loading" class="stage__state">{{ t('common.loading') }}</div>
      <div v-else-if="error" class="stage__state stage__state--error">{{ error }}</div>

      <div
        v-if="textEditor"
        class="text-input"
        :style="{ left: textEditor.sx + 'px', top: textEditor.sy + 'px' }"
      >
        <input
          v-model="textEditor.value"
          type="text"
          :placeholder="t('desktop.annotationPlaceholder')"
          autofocus
          @keydown.enter.prevent="commitText"
          @keydown.esc.prevent="textEditor = null"
        />
        <button type="button" @click="commitText">{{ t('common.confirm') }}</button>
      </div>

      <div v-if="toast" class="stage__toast">{{ toast }}</div>
    </div>

    <div class="statusbar">
      <span>{{ t('desktop.editorHint') }}</span>
    </div>
  </div>
</template>

<style scoped>
.ieditor { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--ie-stage-bg); }
.toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--ie-stroke);
  background: var(--ie-toolbar-bg);
  flex-wrap: wrap;
}
.toolbar__group { display: flex; align-items: center; gap: 3px; }
.toolbar__spacer { flex: 1; min-width: 8px; }
.toolbar__sep { width: 1px; height: 22px; background: var(--ie-sep); margin: 0 2px; }

.tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ie-fg);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.tool svg { width: 16px; height: 16px; }
.tool:hover { background: var(--ie-hover); color: var(--ie-fg); }
.tool.is-active { background: var(--ie-active-bg); border-color: var(--ie-active-border); color: var(--ie-active-fg); }
.tool--icon { min-width: 30px; padding: 0 6px; font-size: 16px; }
.tool--text { font-size: 12px; padding: 0 7px; }
.tool--blur { border-color: var(--ie-active-border); color: var(--ie-active-fg); }
.tool--del { border-color: var(--mc-danger-border); color: var(--mc-danger); }
.tool:disabled { opacity: 0.35; cursor: not-allowed; }

.prop { display: inline-flex; align-items: center; }
.prop input[type='color'] { width: 26px; height: 24px; padding: 0; border: 1px solid var(--ie-sep); border-radius: 4px; background: none; cursor: pointer; }
.prop input[type='number'] { width: 46px; height: 24px; padding: 0 5px; border: 1px solid var(--ie-sep); border-radius: 4px; background: var(--ie-toolbar-bg); color: var(--ie-zoom); font: inherit; font-size: 11px; }
.zoom { min-width: 44px; text-align: center; font-size: 12px; font-weight: 600; color: var(--ie-zoom); font-variant-numeric: tabular-nums; }

.dl-icon {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: #2667d4;
  color: #fff;
  cursor: pointer;
}
.dl-icon:hover { background: #3478e8; }
.dl-icon svg { width: 16px; height: 16px; }

.stage {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--ie-stage-bg);
  background-image: linear-gradient(var(--ie-grid) 1px, transparent 1px), linear-gradient(90deg, var(--ie-grid) 1px, transparent 1px);
  background-size: 20px 20px;
}
.stage__state {
  position: absolute;
  z-index: 4;
  padding: 10px 18px;
  border-radius: 8px;
  background: var(--ie-overlay-bg);
  color: var(--ie-overlay-fg);
  font-size: 13px;
}
.stage__state--error { color: #f6685d; }
.stage__wrap { position: relative; transform-origin: center center; line-height: 0; }
.stage__canvas { display: block; max-width: none; cursor: crosshair; touch-action: none; box-shadow: 0 12px 40px #0009; }
.stage__canvas.is-pan { cursor: grab; }
.stage__canvas.is-pointer { cursor: default; }
.stage__selection {
  position: absolute;
  pointer-events: none;
  box-sizing: border-box;
}
.stage__selection.is-blur {
  box-shadow: none;
}
.stage__handle {
  position: absolute;
  width: 10px;
  height: 10px;
  padding: 0;
  border: 2px solid #fff;
  border-radius: 50%;
  background: var(--td-brand-color, #2667d4);
  box-shadow: 0 1px 4px #0008;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  cursor: nwse-resize;
  z-index: 3;
}
.stage__handle--n,
.stage__handle--s { cursor: ns-resize; }
.stage__handle--ne,
.stage__handle--sw { cursor: nesw-resize; }
.stage__handle:hover { background: #4ade80; transform: translate(-50%, -50%) scale(1.2); }
.stage__selected {
  position: absolute;
  border: 1px dashed #4ade80;
  pointer-events: none;
}
.text-input {
  position: absolute;
  z-index: 5;
  display: flex;
  gap: 4px;
  transform: translateY(-100%);
}
.text-input input {
  min-width: 180px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--ie-active-border);
  border-radius: 5px;
  background: var(--ie-toolbar-bg);
  color: var(--ie-zoom);
  font: inherit;
  font-size: 12px;
  outline: 0;
}
.text-input button {
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 5px;
  background: #2667d4;
  color: #fff;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.stage__toast {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  padding: 7px 14px;
  border-radius: 6px;
  background: var(--ie-overlay-bg);
  border: 1px solid var(--ie-overlay-border);
  color: var(--ie-overlay-fg);
  font-size: 12px;
}
.statusbar {
  flex: none;
  padding: 6px 12px;
  border-top: 1px solid var(--ie-stroke);
  background: var(--ie-toolbar-bg);
  color: var(--ie-muted);
  font-size: 11px;
}
</style>
