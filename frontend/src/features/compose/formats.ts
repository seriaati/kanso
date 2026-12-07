import { ZWSP } from './editor'
import { blockOf } from './markdown'

export type Format = 'bold' | 'italic' | 'link' | 'bullets' | 'numbers' | 'code' | 'codeBlock' | 'quote'

const TAGS: [Format, string][] = [
  ['bold', 'b, strong'],
  ['italic', 'i, em'],
  ['link', 'a'],
  ['code', 'code'],
  ['codeBlock', 'pre'],
  ['quote', 'blockquote'],
]

function within(node: Node, selector: string, root: Node): Element | null {
  const found = (node instanceof Element ? node : node.parentElement)?.closest(selector)
  return found && root.contains(found) ? found : null
}

/** Text nodes with some visible selected text; text that only touches the selection's edge is left out. */
function selectedTexts(range: Range): Node[] {
  const root = range.commonAncestorContainer
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const texts: Node[] = []
  for (let node = root instanceof Text ? root : walker.nextNode(); node instanceof Text; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    if (node.data.slice(start, end).replaceAll(ZWSP, '').trim()) texts.push(node)
  }
  return texts
}

/** Every format that any of the selected text has, or the caret is in. */
export function selectedFormats(editor: HTMLElement): Set<Format> {
  const formats = new Set<Format>()
  const selection = getSelection()
  if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return formats
  const range = selection.getRangeAt(0)
  const texts = range.collapsed ? [] : selectedTexts(range)
  for (const node of texts.length ? texts : [range.startContainer]) {
    for (const [format, selector] of TAGS) if (within(node, selector, editor)) formats.add(format)
    const list = within(node, 'ul, ol', editor)
    if (list) formats.add(list.tagName === 'UL' ? 'bullets' : 'numbers')
  }
  return formats
}

/** The node in `copy` (a deep clone of `root`) at the same place as `node` in `root`. */
function counterpart(node: Node, root: Node, copy: Node): Node {
  const path: number[] = []
  for (let at = node; at !== root; at = at.parentNode!) path.unshift(Array.prototype.indexOf.call(at.parentNode!.childNodes, at))
  return path.reduce((at, index) => at.childNodes[index], copy)
}

function wrapLike(element: Element, content: DocumentFragment): Element {
  const wrapper = element.cloneNode(false) as Element
  wrapper.append(content)
  return wrapper
}

function textOffset(root: Node, node: Node, offset: number): number {
  const range = document.createRange()
  range.setStart(root, 0)
  range.setEnd(node, offset)
  return range.toString().length
}

function textPoint(root: Node, offset: number): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let left = offset, node = walker.nextNode(); node instanceof Text; node = walker.nextNode()) {
    if (left <= node.length) return [node, left]
    left -= node.length
  }
  return [root, root.childNodes.length]
}

/** Takes the selection out of inline code (with only a caret, the code it is in); the rest stays code. */
export function removeInlineCode(editor: HTMLElement) {
  const selection = getSelection()
  if (!selection?.rangeCount) return
  const range = selection.getRangeAt(0).cloneRange()
  const caretCode = range.collapsed && within(range.startContainer, 'code', editor)
  if (caretCode) range.selectNodeContents(caretCode)

  // The line is changed in a copy, where plain DOM edits are safe, then put back whole with
  // execCommand (so Undo works). HTML inserted at the edge of a <code> or <b> lands inside or
  // outside it as Chrome sees fit; an emptied line has no such edge.
  const line = blockOf(range.commonAncestorContainer, editor)
  const copy = line.cloneNode(true) as HTMLElement
  const inCopy = document.createRange()
  inCopy.setStart(counterpart(range.startContainer, line, copy), range.startOffset)
  inCopy.setEnd(counterpart(range.endContainer, line, copy), range.endOffset)
  // Code the selection starts or ends in is split there; the selected part is then unwrapped.
  const endCode = within(inCopy.endContainer, 'code', copy)
  if (endCode) {
    const tail = document.createRange()
    tail.setStart(inCopy.endContainer, inCopy.endOffset)
    tail.setEnd(endCode, endCode.childNodes.length)
    endCode.after(wrapLike(endCode, tail.extractContents()))
  }
  const startCode = within(inCopy.startContainer, 'code', copy)
  if (startCode) {
    const head = document.createRange()
    head.setStart(startCode, 0)
    head.setEnd(inCopy.startContainer, inCopy.startOffset)
    startCode.before(wrapLike(startCode, head.extractContents()))
  }
  const selected = [...copy.querySelectorAll('code')].filter((code) => inCopy.intersectsNode(code))
  for (const code of selected) code.replaceWith(...code.childNodes)
  for (const code of copy.querySelectorAll('code')) if (!code.textContent) code.remove()

  const start = textOffset(line, range.startContainer, range.startOffset)
  const end = textOffset(line, range.endContainer, range.endOffset)
  selection.selectAllChildren(line)
  document.execCommand('delete')
  document.execCommand('insertHTML', false, copy.innerHTML)
  if (line.isConnected) selection.setBaseAndExtent(...textPoint(line, start), ...textPoint(line, end))
}
