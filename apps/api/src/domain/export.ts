// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Agreement version export: one version rendered as a standalone Markdown or
 * HTML document for readers without an account. Everything here is pure (no
 * database); the route builds an ExportModel and picks a renderer.
 *
 * Every value from the database is untrusted text. In Markdown it is escaped
 * so it cannot add links, images or HTML; in HTML it is entity-escaped, a
 * MARKDOWN body is rendered by a small escaping renderer, and an HTML body is
 * reduced to an allowlist of tags and attributes. The HTML document also
 * carries a Content-Security-Policy that blocks scripts and remote loads.
 */

export type ExportFormat = 'md' | 'html'

export const EXPORT_FORMATS: readonly ExportFormat[] = ['md', 'html']

export type ExportRaci = { role: string; target: string; notes: string | null }

export type ExportMeasure = {
  name: string
  fields: [label: string, value: string | null][]
  raci: ExportRaci[]
}

export type ExportApproval = { approver: string; status: string; actionedAt: Date | null; comment: string | null }

export type ExportModel = {
  agreement: { code: string; title: string; typeCode: string; clientName: string | null; owningTeamName: string | null; archived: boolean }
  version: {
    number: number
    title: string
    statusCode: string
    formatCode: string
    effectiveFrom: string | null
    reviewDueDate: string | null
    approvalDate: Date | null
    ownerTeamName: string | null
    summaryOfChanges: string | null
    documentBody: string | null
  }
  services: string[]
  parties: { partyType: string; party: string; roleLabel: string; notes: string | null }[]
  raci: ExportRaci[]
  measures: ExportMeasure[]
  approvals: ExportApproval[]
  generatedAt: Date
}

/** Statuses whose content went through approval; anything else is marked as not approved. */
export const APPROVED_STATUSES = new Set(['APPROVED', 'ACTIVE', 'SUPERSEDED', 'RETIRED'])

export const EXPORT_FOOTER_YEAR = '2026'
const LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.txt'

// ── Formatting ────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')

/** A UTC instant as `yyyy-MM-dd HH:mm:ss UTC` (server-side, so the zone is stated). */
export function formatUtcStamp(value: Date | null | undefined): string | null {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())} ${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())} UTC`
}

/** A DATE column value as `yyyy-MM-dd` (they arrive as strings; anything else is dropped). */
export function formatDateOnly(value: string | null | undefined): string | null {
  if (value == null) return null
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value))
  return match ? match[1]! : null
}

/** Line ends normalised to \n. */
const normaliseNewlines = (text: string) => text.replace(/\r\n?/g, '\n')

/** The download file name: `<code>-v<n>.<ext>` (cleaned again by contentDisposition). */
export function exportFileName(code: string, versionNumber: number, format: ExportFormat): string {
  const base = code.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '.').replace(/^[._]+|[._]+$/g, '') || 'agreement'
  return `${base.slice(0, 100)}-v${versionNumber}.${format}`
}

const statusLabel = (code: string) => code.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())

function detailRows(model: ExportModel): [string, string | null][] {
  const { agreement, version } = model
  return [
    ['Agreement', `${agreement.code} — ${agreement.title}`],
    ['Type', agreement.typeCode],
    ['Client', agreement.clientName],
    ['Owning team', agreement.owningTeamName],
    ['Version', `${version.number} — ${version.title}`],
    ['Status', statusLabel(version.statusCode)],
    ['Version owner team', version.ownerTeamName],
    ['Effective from', formatDateOnly(version.effectiveFrom)],
    ['Review due', formatDateOnly(version.reviewDueDate)],
    ['Approved at', formatUtcStamp(version.approvalDate)],
    ['Summary of changes', version.summaryOfChanges?.trim() ? version.summaryOfChanges : null],
  ]
}

function notices(model: ExportModel): string[] {
  const list: string[] = []
  // RETIRED is reachable from DRAFT and UNDER_REVIEW too: only an approval date proves it was approved.
  const approved =
    APPROVED_STATUSES.has(model.version.statusCode) && (model.version.statusCode !== 'RETIRED' || model.version.approvalDate != null)
  if (!approved) {
    list.push(`This version is ${statusLabel(model.version.statusCode).toLowerCase()} and has not been approved.`)
  }
  if (model.agreement.archived) list.push('This agreement is archived.')
  return list
}

const generatedLine = (model: ExportModel) => `Exported ${formatUtcStamp(model.generatedAt)} from the Agreement Repository.`

// ── Markdown ──────────────────────────────────────────────────────────────────

/**
 * Inline Markdown text: one line, with every character that could start
 * emphasis, code, a link, an image, HTML, a table cell or an entity escaped,
 * and a leading list, heading or quote marker escaped.
 */
export function mdText(value: string | null | undefined): string {
  if (value == null || value.trim() === '') return '—'
  return normaliseNewlines(value)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ')
    .replace(/[\\`*_[\]<>|~&]/g, (c) => `\\${c}`)
    // Only at the start, and only in the shape that begins a list, heading,
    // rule or quote, so values like "-5" and "99.9" stay as typed.
    .replace(/^([-+](?=[\s\-=]|$)|#(?=[\s#]|$)|=)/, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
}

/** A fenced code block whose fence is longer than any backtick run inside it. */
export function mdFence(text: string, info = ''): string {
  let longest = 0
  for (let i = 0, run = 0; i <= text.length; i++) {
    if (text[i] === '`') run++
    else {
      if (run > longest) longest = run
      run = 0
    }
  }
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${info}\n${text.replace(/\n+$/, '')}\n${fence}`
}

function mdTable(headers: string[], rows: (string | null)[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  return [line(headers), line(headers.map(() => '---')), ...rows.map((row) => line(row.map((cell) => mdText(cell))))].join('\n')
}

/**
 * A Markdown body with its ATX headings two levels lower (capped at ######),
 * so they sit under the export's own "Document" heading. Fenced code is left alone.
 */
export function shiftMarkdownHeadings(body: string): string {
  let fence: string | null = null
  const out: string[] = []
  // The previous line can be a Setext heading's text: a plain paragraph line.
  let paragraph = false
  for (const line of body.split('\n')) {
    if (fence === null) {
      // An opening fence: a backtick fence's info string has no backtick.
      const opening = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1]
      if (opening) {
        fence = opening
        out.push(line)
        paragraph = false
        continue
      }
    } else {
      // A closing fence: the same character, at least as long, then only spaces.
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = null
      out.push(line)
      continue
    }
    // HTML blocks that run to their own terminator (pre, script, style,
    // textarea, <?, <!X, CDATA) would swallow the export's later sections in
    // renderers that allow HTML: show the "<" as text instead.
    if (/^ {0,3}<(?:(?:pre|script|style|textarea)(?:[\s>]|$)|\?|![A-Za-z[])/i.test(line)) {
      out.push(line.replace('<', '\\<'))
      paragraph = true
      continue
    }
    const setext = /^ {0,3}(=+|-+)[ \t]*$/.exec(line)?.[1]
    if (setext && paragraph) {
      // "Title\n===" / "Title\n---" become ### / #### headings.
      out.push(`${'#'.repeat(setext[0] === '=' ? 3 : 4)} ${out.pop()!.trim()}`)
      paragraph = false
      continue
    }
    const heading = atxHeading(line)
    if (heading) {
      out.push(`${'#'.repeat(Math.min(6, heading.level + 2))} ${heading.text}`)
      paragraph = false
      continue
    }
    out.push(line)
    paragraph = line.trim() !== '' && !/^ {0,3}([>*+-]|\d{1,9}[.)]|\||<)/.test(line)
  }
  // Nothing in the body may swallow the sections after it: close an open
  // fence and an open HTML comment.
  if (fence !== null) out.push(fence)
  const text = out.join('\n')
  return text.lastIndexOf('<!--') > text.lastIndexOf('-->') ? `${text}\n\n-->` : text
}

export function renderMarkdown(model: ExportModel): string {
  const { agreement, version } = model
  const out: string[] = []
  out.push(`# ${mdText(agreement.code)} — ${mdText(agreement.title)}`)
  out.push(`**Version ${version.number}: ${mdText(version.title)}** · ${mdText(statusLabel(version.statusCode))}`)
  for (const notice of notices(model)) out.push(`> **Note:** ${mdText(notice)}`)

  out.push('## Details', mdTable(['Field', 'Value'], detailRows(model).map(([label, value]) => [label, value])))

  out.push('## Services', model.services.length ? model.services.map((name) => `- ${mdText(name)}`).join('\n') : '_None._')

  out.push(
    '## Parties',
    model.parties.length
      ? mdTable(['Type', 'Party', 'Role', 'Notes'], model.parties.map((p) => [statusLabel(p.partyType), p.party, p.roleLabel, p.notes]))
      : '_None._',
  )

  out.push('## RACI', model.raci.length ? mdTable(['Role', 'Assigned to', 'Notes'], model.raci.map((r) => [r.role, r.target, r.notes])) : '_None._')

  out.push('## Measures')
  if (model.measures.length === 0) out.push('_None._')
  for (const measure of model.measures) {
    out.push(`### ${mdText(measure.name)}`)
    out.push(mdTable(['Field', 'Value'], measure.fields.filter(([, value]) => value != null)))
    if (measure.raci.length) out.push(mdTable(['Role', 'Assigned to', 'Notes'], measure.raci.map((r) => [r.role, r.target, r.notes])))
  }

  out.push('## Document')
  const body = normaliseNewlines(version.documentBody ?? '')
  if (body.trim() === '') out.push('_No document body._')
  else if (version.formatCode === 'MARKDOWN') out.push(shiftMarkdownHeadings(body).replace(/\n+$/, ''))
  else out.push(mdFence(body, version.formatCode === 'HTML' ? 'html' : 'text'))

  out.push(
    '## Approval record',
    model.approvals.length
      ? mdTable(
          ['Approver', 'Decision', 'Decided at', 'Comment'],
          model.approvals.map((a) => [a.approver, statusLabel(a.status), formatUtcStamp(a.actionedAt), a.comment]),
        )
      : '_No approvals recorded._',
  )

  out.push('---', `_${mdText(generatedLine(model))}_`, `© ${EXPORT_FOOTER_YEAR} UncleJS — Licensed under [AGPL-3.0-or-later](${LICENSE_URL})`)
  return `${out.join('\n\n')}\n`
}

// ── HTML ──────────────────────────────────────────────────────────────────────

/** Entity-escape text for an HTML text node or a double-quoted attribute. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

const SAFE_URL = /^(https?:\/\/|mailto:)/i

/** A link target kept only for http(s) and mailto; null for anything else. */
export function safeUrl(raw: string): string | null {
  const url = raw.trim()
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f"'<>`\\]/.test(url)) return null
  return SAFE_URL.test(url) ? url : null
}

/**
 * Inline Markdown to HTML: code spans, **strong**, *em* / _em_ and
 * [links](https://...) only. The text is escaped first and every pattern
 * works on the escaped text, so no markup in the source survives.
 */
export function markdownInline(source: string): string {
  // Backtick runs in one pass; a run opens a code span when a later run of
  // the same length closes it (linear: each length keeps a moving pointer).
  const runs: { start: number; length: number }[] = []
  for (let i = 0; i < source.length; ) {
    if (source[i] !== '`') {
      i++
      continue
    }
    let j = i
    while (j < source.length && source[j] === '`') j++
    runs.push({ start: i, length: j - i })
    i = j
  }
  const byLength = new Map<number, number[]>()
  runs.forEach((run, index) => {
    const list = byLength.get(run.length)
    if (list) list.push(index)
    else byLength.set(run.length, [index])
  })
  const pointer = new Map<number, number>()
  let html = ''
  let textStart = 0
  for (let r = 0; r < runs.length; r++) {
    const open = runs[r]!
    if (open.start < textStart) continue
    const same = byLength.get(open.length)!
    let p = pointer.get(open.length) ?? 0
    while (p < same.length && same[p]! <= r) p++
    pointer.set(open.length, p)
    if (p >= same.length) continue
    const close = runs[same[p]!]!
    pointer.set(open.length, p + 1)
    const code = source.slice(open.start + open.length, close.start)
    html += inlineText(source.slice(textStart, open.start))
    // One leading and trailing space is stripped when the span is not all spaces.
    const strip = code.length > 2 && code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)
    html += `<code>${escapeHtml(strip ? code.slice(1, -1) : code)}</code>`
    textStart = close.start + close.length
    r = same[p]!
  }
  return html + inlineText(source.slice(textStart))
}

function inlineText(text: string): string {
  // Links first, on the raw text, so the URL is checked before escaping.
  let html = ''
  let rest = text
  if (!text.includes('](')) return emphasis(escapeHtml(text))
  const link = /\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)/
  for (let match = link.exec(rest); match; match = link.exec(rest)) {
    html += emphasis(escapeHtml(rest.slice(0, match.index)))
    const url = safeUrl(match[2]!)
    const label = emphasis(escapeHtml(match[1]!))
    html += url ? `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${label}</a>` : label
    rest = rest.slice(match.index + match[0].length)
  }
  return html + emphasis(escapeHtml(rest))
}

function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?=\S)([^_]*?\S)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, '$1<em>$2</em>')
}

function isTableDivider(line: string): boolean {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
}

/** An ATX heading's level and text, or null (scanned by hand: no backtracking on long lines). */
function atxHeading(line: string): { level: number; text: string } | null {
  let i = 0
  while (i < 3 && line[i] === ' ') i++
  let level = 0
  while (line[i + level] === '#') level++
  if (level < 1 || level > 6) return null
  const after = line.slice(i + level)
  if (after !== '' && !/^[ \t]/.test(after)) return null
  let text = after.trim()
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  if (end === 0) text = ''
  else if (end < text.length && /[ \t]/.test(text[end - 1]!)) text = text.slice(0, end).trimEnd()
  return { level, text }
}

/** Block quotes nest at most this deep; deeper markers are kept as text. */
const MAX_QUOTE_DEPTH = 8

const tableCells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))

/**
 * A Markdown body as HTML: ATX headings (shifted below the export's own),
 * paragraphs, fenced code, block quotes, flat bullet and numbered lists,
 * pipe tables and rules. Raw HTML in the source is shown as text.
 */
export function markdownToHtml(source: string, depth = 0): string {
  const lines = normaliseNewlines(source).split('\n')
  const out: string[] = []
  let i = 0
  const paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) out.push(`<p>${paragraph.map((line) => markdownInline(line.trim())).join('<br>\n')}</p>`)
    paragraph.length = 0
  }
  while (i < lines.length) {
    const line = lines[i]!
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      flush()
      const marker = fence[1]!
      const code: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) code.push(lines[i++]!)
      i++
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }
    if (line.trim() === '') {
      flush()
      i++
      continue
    }
    const heading = atxHeading(line)
    if (heading) {
      flush()
      const level = Math.min(6, heading.level + 2)
      out.push(`<h${level}>${markdownInline(heading.text)}</h${level}>`)
      i++
      continue
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      out.push('<hr>')
      i++
      continue
    }
    if (depth < MAX_QUOTE_DEPTH && /^\s{0,3}>/.test(line)) {
      flush()
      const quoted: string[] = []
      while (i < lines.length && /^\s{0,3}>/.test(lines[i]!)) quoted.push(lines[i++]!.replace(/^\s{0,3}> ?/, ''))
      out.push(`<blockquote>${markdownToHtml(quoted.join('\n'), depth + 1)}</blockquote>`)
      continue
    }
    const bullet = /^\s*[-*+]\s+/
    const numbered = /^\s*(\d{1,9})[.)]\s+/
    if (bullet.test(line) || numbered.test(line)) {
      flush()
      const ordered = !bullet.test(line)
      const pattern = ordered ? numbered : bullet
      const items: string[] = []
      while (i < lines.length && pattern.test(lines[i]!)) items.push(lines[i++]!.replace(pattern, ''))
      const start = ordered ? Number(numbered.exec(line)![1]) : 1
      const tag = ordered ? 'ol' : 'ul'
      const startAttr = ordered && start !== 1 ? ` start="${start}"` : ''
      out.push(`<${tag}${startAttr}>${items.map((item) => `<li>${markdownInline(item.trim())}</li>`).join('')}</${tag}>`)
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]!)) {
      flush()
      const head = tableCells(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim() !== '') rows.push(tableCells(lines[i++]!))
      const cell = (tag: string, value: string | undefined) => `<${tag}>${markdownInline(value ?? '')}</${tag}>`
      out.push(
        `<table><thead><tr>${head.map((h) => cell('th', h)).join('')}</tr></thead><tbody>${rows
          .map((row) => `<tr>${head.map((_, c) => cell('td', row[c])).join('')}</tr>`)
          .join('')}</tbody></table>`,
      )
      continue
    }
    paragraph.push(line)
    i++
  }
  flush()
  return out.join('\n')
}

/** Tags kept from an HTML body (attributes are dropped unless listed below). */
const HTML_ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'small', 'mark',
  'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'caption', 'a', 'span', 'div', 'abbr',
])

/**
 * Elements removed with everything inside: raw-text and RCDATA elements
 * (their content is not markup and would come out unescaped), active content,
 * forms, embedded documents, images (remote loads) and foreign content.
 */
const HTML_DROPPED_TAGS = new Set([
  'script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext', 'template',
  'object', 'embed', 'applet', 'frame', 'frameset', 'svg', 'math', 'form', 'input', 'button', 'select', 'option',
  'img', 'picture', 'video', 'audio', 'source', 'track', 'canvas', 'map', 'area', 'head', 'meta', 'link', 'base', 'param',
  'portal', 'dialog', 'slot',
])

const SPAN_ATTRIBUTE = /^[1-9][0-9]{0,2}$/

/**
 * An HTML body reduced to the allowlist: other elements are unwrapped (their
 * text kept) or, for the dropped ones, removed; comments go; only
 * http(s)/mailto hrefs on links and numeric colspan/rowspan/start survive.
 * Uses Bun's HTMLRewriter (lol-html), an HTML5 tokenizer.
 */
export function sanitizeHtml(source: string): string {
  const rewriter = new HTMLRewriter()
    .on('*', {
      element(element) {
        const tag = element.tagName.toLowerCase()
        if (HTML_DROPPED_TAGS.has(tag) || tag.includes(':')) {
          element.remove()
          return
        }
        const keep = new Map<string, string>()
        for (const [name, value] of element.attributes) {
          const attr = name.toLowerCase()
          if (tag === 'a' && attr === 'href') {
            const url = safeUrl(value)
            if (url) keep.set('href', url)
          } else if ((tag === 'td' || tag === 'th') && (attr === 'colspan' || attr === 'rowspan') && SPAN_ATTRIBUTE.test(value)) {
            keep.set(attr, value)
          } else if (tag === 'ol' && attr === 'start' && /^[0-9]{1,9}$/.test(value)) {
            keep.set(attr, value)
          }
        }
        for (const [name] of [...element.attributes]) element.removeAttribute(name)
        if (!HTML_ALLOWED_TAGS.has(tag)) {
          element.removeAndKeepContent()
          return
        }
        for (const [name, value] of keep) element.setAttribute(name, value)
        if (tag === 'a' && keep.has('href')) element.setAttribute('rel', 'noopener noreferrer')
      },
      comments(comment) {
        comment.remove()
      },
    })
    .onDocument({
      // Text comes through raw, so a lone "<" next to something removed
      // (a comment, an unwrapped tag) could form a new tag: escape it here,
      // so every "<" left in the output belongs to a tag the rewriter kept.
      text(text) {
        if (/[<>]/.test(text.text)) text.replace(text.text.replace(/</g, '&lt;').replace(/>/g, '&gt;'), { html: true })
      },
      comments(comment) {
        comment.remove()
      },
      // A doctype token runs to the first ">" and is passed through raw, so
      // "<!DOCTYPE <a onclick=...>" would smuggle a tag: remove it whole.
      doctype(doctype) {
        doctype.remove()
      },
    })
  return balanceTags(rewriter.transform(source))
}

const VOID_TAGS = new Set(['br', 'hr'])
const INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'small', 'mark', 'code', 'a', 'span', 'abbr'])

/**
 * The attributes of a tag the rewriter kept, parsed again and re-checked
 * (never copied as written), in the form setAttribute writes them.
 */
function cleanAttributes(tag: string, raw: string): string {
  let out = ''
  for (const [, name, value] of raw.matchAll(/([a-z]+)="([^"<>]*)"/g)) {
    if (tag === 'a' && name === 'href') {
      const url = safeUrl(value!.replace(/&amp;/g, '&'))
      if (url) out += ` href="${escapeHtml(url)}" rel="noopener noreferrer"`
    } else if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan') && SPAN_ATTRIBUTE.test(value!)) {
      out += ` ${name}="${value}"`
    } else if (tag === 'ol' && name === 'start' && /^[0-9]{1,9}$/.test(value!)) {
      out += ` start="${value}"`
    }
  }
  return out
}

// Between tags only text is left; an unfinished tag the rewriter passed
// through raw (e.g. '<a href="x' at the end) is shown as text, not parsed.
const escapeAngles = (text: string) => text.replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The rewriter's output with every tag balanced: end tags without an open
 * element (which the rewriter passes through) and doctypes are dropped, open
 * elements are closed at the end, and headings move two levels down. So the
 * fragment cannot close the export's own wrapper or style what follows it.
 */
export function balanceTags(html: string): string {
  const open: string[] = []
  let out = ''
  let last = 0
  // No "<" inside a match, so a scan never runs past the next tag (linear).
  const tag = /<(\/?)([A-Za-z][^\s/<>]*)(?=[\s/>])([^<>]*)>|<![^<>]*>/g
  for (let match = tag.exec(html); match; match = tag.exec(html)) {
    out += escapeAngles(html.slice(last, match.index))
    last = tag.lastIndex
    if (match[2] === undefined) continue
    let name = match[2].toLowerCase()
    if (!HTML_ALLOWED_TAGS.has(name)) continue
    const heading = /^h([1-6])$/.exec(name)
    if (heading) name = `h${Math.min(6, Number(heading[1]) + 2)}`
    if (match[1]) {
      const at = open.lastIndexOf(name)
      if (at === -1) continue
      while (open.length > at) out += `</${open.pop()}>`
      continue
    }
    if (name === 'li' || name === 'dd' || name === 'dt') {
      // A browser closes an open li (dd/dt) when a new one starts, through any
      // div, p or inline element on the way; do the same here so the stack
      // stays in step with the browser's and a later </div> cannot reach the
      // export's own markup.
      const closes = name === 'li' ? ['li'] : ['dd', 'dt']
      for (let i = open.length - 1; i >= 0; i--) {
        const node = open[i]!
        if (closes.includes(node)) {
          while (open.length > i) out += `</${open.pop()}>`
          break
        }
        if (node !== 'div' && node !== 'p' && !INLINE_TAGS.has(node)) break
      }
    }
    out += `<${name}${cleanAttributes(name, match[3]!)}>`
    if (!VOID_TAGS.has(name)) open.push(name)
  }
  out += escapeAngles(html.slice(last))
  while (open.length) out += `</${open.pop()}>`
  return out
}

const HTML_STYLE = `
:root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --border: #d1d9e0; --bg: #ffffff; --soft: #f6f8fa; --accent: #0969da; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9198a1; --border: #3d444d; --bg: #0d1117; --soft: #151b23; --accent: #4493f8; } }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 60rem; padding: 2rem 1.5rem; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--fg); background: var(--bg); }
h1 { font-size: 1.6rem; margin: 0 0 .25rem; } h2 { font-size: 1.25rem; margin: 2rem 0 .5rem; border-bottom: 1px solid var(--border); padding-bottom: .25rem; }
h3 { font-size: 1.05rem; margin: 1.25rem 0 .5rem; } h4, h5, h6 { font-size: 1rem; margin: 1rem 0 .4rem; }
.subtitle { color: var(--muted); margin: 0 0 1rem; }
.notice { border: 1px solid #d4a72c; background: color-mix(in srgb, #d4a72c 15%, var(--bg)); padding: .5rem .75rem; border-radius: 6px; margin: .5rem 0; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0 1rem; }
th, td { border: 1px solid var(--border); padding: .35rem .6rem; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: var(--soft); } table.kv th { width: 14rem; }
pre { background: var(--soft); border: 1px solid var(--border); padding: .75rem; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .9em; }
blockquote { margin: .5rem 0; padding: 0 1rem; border-left: 3px solid var(--border); color: var(--muted); }
a { color: var(--accent); } .none { color: var(--muted); font-style: italic; }
.document { border: 1px solid var(--border); border-radius: 6px; padding: .25rem 1rem; overflow-wrap: anywhere; }
.multiline { white-space: pre-wrap; }
footer { margin-top: 2.5rem; padding-top: .75rem; border-top: 1px solid var(--border); color: var(--muted); font-size: .85rem; }
@media print { body { max-width: none; padding: 0; } a { color: inherit; } h2 { break-after: avoid; } tr { break-inside: avoid; } }
`

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"

/** The Content-Security-Policy sent with (and embedded in) the HTML export. */
export const HTML_EXPORT_CSP = CSP

function htmlCell(value: string | null | undefined, multiline = false): string {
  if (value == null || value.trim() === '') return '<span class="none">—</span>'
  const text = escapeHtml(normaliseNewlines(value))
  return multiline && text.includes('\n') ? `<span class="multiline">${text}</span>` : text
}

function htmlTable(headers: string[], rows: (string | null)[][], className = ''): string {
  const cls = className ? ` class="${className}"` : ''
  return `<table${cls}><thead><tr>${headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${htmlCell(cell, true)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`
}

function htmlKeyValue(rows: [string, string | null][]): string {
  return `<table class="kv"><tbody>${rows.map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${htmlCell(value, true)}</td></tr>`).join('')}</tbody></table>`
}

const NONE = (text: string) => `<p class="none">${escapeHtml(text)}</p>`

function htmlBody(model: ExportModel): string {
  const body = normaliseNewlines(model.version.documentBody ?? '')
  if (body.trim() === '') return NONE('No document body.')
  if (model.version.formatCode === 'MARKDOWN') return `<section class="document">${markdownToHtml(body)}</section>`
  if (model.version.formatCode === 'HTML') return `<section class="document">${sanitizeHtml(body)}</section>`
  return `<pre>${escapeHtml(body)}</pre>`
}

export function renderHtml(model: ExportModel): string {
  const { agreement, version } = model
  const title = `${agreement.code} — ${agreement.title} (version ${version.number})`
  const parts: string[] = []
  parts.push(`<h1>${escapeHtml(agreement.code)} — ${escapeHtml(agreement.title)}</h1>`)
  parts.push(`<p class="subtitle"><strong>Version ${version.number}: ${escapeHtml(version.title)}</strong> · ${escapeHtml(statusLabel(version.statusCode))}</p>`)
  for (const notice of notices(model)) parts.push(`<p class="notice" role="note"><strong>Note:</strong> ${escapeHtml(notice)}</p>`)
  parts.push('<h2>Details</h2>', htmlKeyValue(detailRows(model)))
  parts.push('<h2>Services</h2>', model.services.length ? `<ul>${model.services.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>` : NONE('None.'))
  parts.push(
    '<h2>Parties</h2>',
    model.parties.length
      ? htmlTable(['Type', 'Party', 'Role', 'Notes'], model.parties.map((p) => [statusLabel(p.partyType), p.party, p.roleLabel, p.notes]))
      : NONE('None.'),
  )
  parts.push('<h2>RACI</h2>', model.raci.length ? htmlTable(['Role', 'Assigned to', 'Notes'], model.raci.map((r) => [r.role, r.target, r.notes])) : NONE('None.'))
  parts.push('<h2>Measures</h2>')
  if (model.measures.length === 0) parts.push(NONE('None.'))
  for (const measure of model.measures) {
    parts.push(`<h3>${escapeHtml(measure.name)}</h3>`, htmlKeyValue(measure.fields.filter(([, value]) => value != null)))
    if (measure.raci.length) parts.push(htmlTable(['Role', 'Assigned to', 'Notes'], measure.raci.map((r) => [r.role, r.target, r.notes])))
  }
  parts.push('<h2>Document</h2>', htmlBody(model))
  parts.push(
    '<h2>Approval record</h2>',
    model.approvals.length
      ? htmlTable(
          ['Approver', 'Decision', 'Decided at', 'Comment'],
          model.approvals.map((a) => [a.approver, statusLabel(a.status), formatUtcStamp(a.actionedAt), a.comment]),
        )
      : NONE('No approvals recorded.'),
  )
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${HTML_STYLE}</style>
</head>
<body>
<main>
${parts.join('\n')}
</main>
<footer>
<p>${escapeHtml(generatedLine(model))}</p>
<p>© ${EXPORT_FOOTER_YEAR} UncleJS — Licensed under <a href="${LICENSE_URL}" rel="noopener noreferrer">AGPL-3.0-or-later</a></p>
</footer>
</body>
</html>
`
}
