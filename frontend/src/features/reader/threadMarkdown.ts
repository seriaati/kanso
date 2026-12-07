import type { Address, Message, ThreadDetail } from '../../app/mail'

// A thread as Markdown for the clipboard: each message's header and body, without the quoted
// history of replies (the earlier messages are already there) and without the email's layout.

// With the year: a copy outlives the current one.
const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
const FORWARD = /^\s*(fwd?|转发|轉寄|転送)\s*[:：]/i
// As the backend's trim(): the line that starts a reply's quoted original.
const QUOTE_START =
  /^(On .{0,300}wrote:|-{2,} ?Original Message ?-{2,}|_{10,}|.{0,200}(写道|寫道)[:：]|.{0,200}(が書きました|のメッセージ)[:：]?)\s*$/i
// Preheaders and tracking blocks hide themselves with inline styles.
const HIDDEN = /display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|max-height\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d])/i
// Preheader padding (&zwnj;, &#847;), soft hyphens and other invisible characters. Not U+200D,
// which joins emoji.
const INVISIBLE = /[\u00ad\u200b\u200c\u200e\u200f\u2060\ufeff]|\u034f/g

const SKIP = new Set(['HEAD', 'STYLE', 'SCRIPT', 'TITLE', 'TEMPLATE'])
const LINE = new Set([
  'DIV', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'CENTER', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN',
  'NAV', 'ASIDE', 'ADDRESS', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'FORM',
])
const BLOCK = [...LINE, 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR'].join(',')

export function threadMarkdown(thread: ThreadDetail): string {
  const messages = thread.messages.filter((m) => !m.draft)
  const parts = messages.map((m) => messageMarkdown(m, messages.length > 1))
  return `# ${thread.subject || '(no subject)'}\n\n${parts.join('\n\n---\n\n')}\n`
}

function messageMarkdown(message: Message, inThread: boolean) {
  const header = [
    `**From:** ${address(message.sender)}`,
    message.to.length > 0 && `**To:** ${message.to.map(address).join(', ')}`,
    message.cc.length > 0 && `**Cc:** ${message.cc.map(address).join(', ')}`,
    `**Date:** ${DATE.format(new Date(message.date))}`,
  ]
  const files = message.attachments.filter((a) => !a.inline).map((a) => a.filename)
  if (files.length > 0) header.push(`**Attachments:** ${files.join(', ')}`)
  // A reply that starts a thread keeps its quote: nothing else holds the original.
  const keepQuotes = !inThread || FORWARD.test(message.subject)
  const body = message.body_html !== null ? htmlMarkdown(message.body_html, keepQuotes) : (message.body_text ?? '').trim()
  return `${header.filter(Boolean).join('\n')}\n\n${keepQuotes ? body : cutQuote(body)}`
}

const address = (a: Address) => (a.name ? `${a.name} <${a.email}>` : a.email)

function cutQuote(text: string) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => QUOTE_START.test(line.trim()))
  return (start < 0 ? text : lines.slice(0, start).join('\n')).trim()
}

function htmlMarkdown(html: string, keepQuotes: boolean) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  if (!keepQuotes) removeQuotes(doc)
  return render(doc.body, { bold: false, italic: false, listDepth: 0 })
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function removeQuotes(doc: Document) {
  // Gmail's quote; a forwarded message inside a reply stays.
  for (const quote of doc.querySelectorAll('.gmail_quote'))
    if (!quote.querySelector('.gmail_attr')?.textContent?.includes('Forwarded message')) quote.remove()
  doc.querySelectorAll('.yahoo_quoted').forEach((quote) => quote.remove())
  // Outlook puts the quote after a marker, in the same parent.
  for (const marker of doc.querySelectorAll('#appendonsend, #divRplyFwdMsg')) {
    const hr = marker.previousElementSibling
    if (hr?.tagName === 'HR') hr.remove()
    while (marker.nextSibling) marker.nextSibling.remove()
    marker.remove()
  }
}

type Context = { bold: boolean; italic: boolean; listDepth: number }

function render(node: Node, ctx: Context): string {
  const writer = new Writer()
  writer.walk(node, ctx)
  return writer.out
}

// Lays out text the way a browser does: a <div> starts a new line, a <p> a new paragraph, and
// inline whitespace collapses. Plain containers write into the same buffer, so Gmail's
// <div><br></div> stays a blank line.
class Writer {
  out = ''

  atLineStart() {
    return this.out === '' || this.out.endsWith('\n')
  }

  /** At least this many line breaks before what comes next (none at the start). */
  ensure(newlines: number) {
    if (this.out === '') return
    this.out = this.out.replace(/[ \t]+$/, '')
    const have = /\n*$/.exec(this.out)![0].length
    if (have < newlines) this.out += '\n'.repeat(newlines - have)
  }

  put(text: string) {
    this.out += this.atLineStart() ? text.trimStart() : text
  }

  block(text: string, newlines: number) {
    if (!text.trim()) return
    this.ensure(newlines)
    this.out += text
    this.ensure(newlines)
  }

  walk(parent: Node, ctx: Context) {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        this.put((node.textContent ?? '').replace(INVISIBLE, '').replace(/\s+/g, ' '))
        continue
      }
      if (!(node instanceof Element) || SKIP.has(node.tagName) || HIDDEN.test(node.getAttribute('style') ?? '')) continue
      const tag = node.tagName
      if (tag === 'BR') {
        this.out = this.out.replace(/[ \t]+$/, '') + '\n'
      } else if (tag === 'IMG') {
        // Gmail writes emoji as images.
        const alt = node.getAttribute('alt') ?? ''
        if (/^\p{Extended_Pictographic}/u.test(alt)) this.put(alt)
      } else if (/^H[1-6]$/.test(tag)) {
        const text = render(node, ctx).replace(/\s+/g, ' ').trim()
        if (text) this.block(`${'#'.repeat(Number(tag[1]))} ${text}`, 2)
      } else if (tag === 'HR') {
        this.block('---', 2)
      } else if (tag === 'PRE') {
        this.block('```\n' + (node.textContent ?? '').replace(/\n$/, '') + '\n```', 2)
      } else if (tag === 'BLOCKQUOTE') {
        const text = render(node, ctx).trim()
        this.block(text.replace(/^/gm, '> ').replace(/^> $/gm, '>'), 2)
      } else if (tag === 'UL' || tag === 'OL') {
        this.block(list(node, ctx), ctx.listDepth > 0 ? 1 : 2)
      } else if (tag === 'TD' || tag === 'TH') {
        // Cells side by side stay on one line: a receipt's "Total $40".
        if (!this.atLineStart() && !this.out.endsWith(' ')) this.put(' ')
        this.walk(node, ctx)
      } else if (tag === 'P' || LINE.has(tag)) {
        const newlines = tag === 'P' ? 2 : 1
        this.ensure(newlines)
        this.walk(node, ctx)
        this.ensure(newlines)
      } else if (node.querySelector(BLOCK)) {
        // An inline element around blocks (a link around a whole card): only its content.
        this.walk(node, ctx)
      } else {
        this.put(inline(node, ctx))
      }
    }
  }
}

function list(node: Element, ctx: Context) {
  const ordered = node.tagName === 'OL'
  let n = Number(node.getAttribute('start') ?? 1) || 1
  const items: string[] = []
  for (const item of node.children) {
    if (item.tagName !== 'LI') continue
    const marker = ordered ? `${n++}. ` : '- '
    const text = render(item, { ...ctx, listDepth: ctx.listDepth + 1 }).trim()
    items.push(marker + text.replace(/\n/g, '\n' + ' '.repeat(marker.length)).replace(/^ +$/gm, ''))
  }
  return items.join('\n')
}

function inline(node: Element, ctx: Context): string {
  const tag = node.tagName
  if (tag === 'A') {
    const text = render(node, ctx)
    const href = node.getAttribute('href') ?? ''
    if (!/^(https?|mailto):/i.test(href) || !text.trim()) return text
    const plain = text.trim()
    if (plain === href || `mailto:${plain}` === href) return text
    return wrap(text, '[', `](${href})`)
  }
  if ((tag === 'B' || tag === 'STRONG') && !ctx.bold) return wrap(render(node, { ...ctx, bold: true }), '**', '**')
  if ((tag === 'I' || tag === 'EM') && !ctx.italic) return wrap(render(node, { ...ctx, italic: true }), '*', '*')
  if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') return wrap(render(node, ctx), '~~', '~~')
  if (tag === 'CODE') return wrap(node.textContent?.replace(/\s+/g, ' ') ?? '', '`', '`')
  return render(node, ctx)
}

/** Marks around the text; its outer spaces stay outside, where Markdown needs them. */
function wrap(text: string, open: string, close: string) {
  const core = text.trim()
  if (!core || core.includes('\n')) return text
  const lead = /^\s*/.exec(text)![0]
  const trail = /\s*$/.exec(text)![0]
  return `${lead}${open}${core}${close}${trail}`
}
