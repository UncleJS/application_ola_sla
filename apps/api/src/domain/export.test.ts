// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import {
  escapeHtml,
  exportFileName,
  formatDateOnly,
  formatUtcStamp,
  HTML_EXPORT_CSP,
  markdownInline,
  markdownToHtml,
  mdFence,
  mdText,
  renderHtml,
  renderMarkdown,
  safeUrl,
  sanitizeHtml,
  balanceTags,
  shiftMarkdownHeadings,
  type ExportModel,
} from './export'

const XSS = '<script>alert(1)</script>"><img src=x onerror=alert(2)>'

function model(overrides: Partial<ExportModel> = {}, version: Partial<ExportModel['version']> = {}): ExportModel {
  return {
    agreement: { code: 'OLA-001', title: 'Network OLA', typeCode: 'OLA', clientName: 'Acme', owningTeamName: 'Ops', archived: false },
    version: {
      number: 2,
      title: 'Second',
      statusCode: 'ACTIVE',
      formatCode: 'MARKDOWN',
      effectiveFrom: '2026-01-02',
      reviewDueDate: '2027-01-02',
      approvalDate: new Date(Date.UTC(2026, 0, 5, 23, 4, 9)),
      ownerTeamName: 'Net',
      summaryOfChanges: 'Changed things',
      documentBody: '# Heading\n\nHello **world**',
      ...version,
    },
    services: ['Zeta', 'Alpha'],
    parties: [{ partyType: 'TEAM', party: 'Ops', roleLabel: 'Provider', notes: 'note' }],
    raci: [{ role: 'Accountable', target: 'Ops', notes: null }],
    measures: [
      {
        name: 'Uptime',
        fields: [
          ['Target', '99.9'],
          ['Formula', null],
        ],
        raci: [{ role: 'Responsible', target: 'Ops', notes: 'm-note' }],
      },
    ],
    approvals: [{ approver: 'Alice', status: 'APPROVED', actionedAt: new Date(Date.UTC(2026, 0, 5, 23, 4, 9)), comment: 'ok' }],
    generatedAt: new Date(Date.UTC(2026, 11, 7, 1, 2, 3)),
    ...overrides,
  }
}

function timed(fn: () => unknown, limitMs = 2000) {
  const start = performance.now()
  expect(() => fn()).not.toThrow()
  expect(performance.now() - start).toBeLessThan(limitMs)
}

describe('formatting helpers', () => {
  test('formatUtcStamp uses UTC regardless of the process time zone', () => {
    // 2026-01-05 23:04:09 UTC is 2026-01-05 18:04:09 in America/New_York.
    expect(formatUtcStamp(new Date('2026-01-05T23:04:09Z'))).toBe('2026-01-05 23:04:09 UTC')
    expect(formatUtcStamp(new Date(Date.UTC(2026, 11, 31, 0, 0, 0)))).toBe('2026-12-31 00:00:00 UTC')
    expect(formatUtcStamp(new Date('2026-03-04T05:06:07Z'))).toBe('2026-03-04 05:06:07 UTC')
  })

  test('formatUtcStamp returns null for invalid, null and non-Date values', () => {
    expect(formatUtcStamp(new Date('nope'))).toBeNull()
    expect(formatUtcStamp(null)).toBeNull()
    expect(formatUtcStamp(undefined)).toBeNull()
    expect(formatUtcStamp('2026-01-01' as unknown as Date)).toBeNull()
  })

  test('formatDateOnly keeps the leading yyyy-MM-dd and drops the rest', () => {
    expect(formatDateOnly('2026-02-03')).toBe('2026-02-03')
    expect(formatDateOnly('2026-02-03T10:00:00Z')).toBe('2026-02-03')
    expect(formatDateOnly(null)).toBeNull()
    expect(formatDateOnly(undefined)).toBeNull()
    expect(formatDateOnly('02/03/2026')).toBeNull()
    expect(formatDateOnly('')).toBeNull()
  })

  test('exportFileName builds <code>-v<n>.<ext> from a cleaned code', () => {
    expect(exportFileName('OLA-001', 3, 'md')).toBe('OLA-001-v3.md')
    expect(exportFileName('SLA 1/2', 1, 'html')).toBe('SLA_1_2-v1.html')
    expect(exportFileName('../../etc/passwd', 1, 'md')).toBe('etc_passwd-v1.md')
    expect(exportFileName('a"b\r\nSet-Cookie: x', 1, 'md')).not.toMatch(/["\r\n:; ]/)
    expect(exportFileName('', 1, 'md')).toBe('agreement-v1.md')
    expect(exportFileName('A..B...C', 2, 'md')).toBe('A.B.C-v2.md')
    expect(exportFileName('///', 1, 'md')).toBe('agreement-v1.md')
    expect(exportFileName('...', 1, 'md')).toBe('agreement-v1.md')
    expect(exportFileName('‮fdp', 1, 'md')).toBe('fdp-v1.md')
  })

  test('exportFileName caps the code at 100 characters', () => {
    expect(exportFileName('A'.repeat(500), 12, 'html')).toBe(`${'A'.repeat(100)}-v12.html`)
  })
})

describe('mdText', () => {
  test('escapes emphasis, code, link, HTML, table and entity characters', () => {
    expect(mdText('a*b_c`d[e]f<g>h|i~j&k\\l')).toBe('a\\*b\\_c\\`d\\[e\\]f\\<g\\>h\\|i\\~j\\&k\\\\l')
  })

  test('escapes a leading list, heading, quote or ordered marker only', () => {
    expect(mdText('- item')).toBe('\\- item')
    expect(mdText('+ item')).toBe('\\+ item')
    expect(mdText('# head')).toBe('\\# head')
    expect(mdText('> quote')).toBe('\\> quote')
    expect(mdText('1. one')).toBe('1\\. one')
    expect(mdText('12) one')).toBe('12\\) one')
    expect(mdText('a - b # c')).toBe('a - b # c')
    expect(mdText('-5')).toBe('-5')
    expect(mdText('99.9')).toBe('99.9')
    expect(mdText('3)x')).toBe('3)x')
    expect(mdText('#tag')).toBe('#tag')
    expect(mdText('---')).toBe('\\---')
    expect(mdText('-')).toBe('\\-')
    expect(mdText('## x')).toBe('\\## x')
    expect(mdText('7.')).toBe('7\\.')
  })

  test('collapses newlines and blank lines into single spaces', () => {
    expect(mdText('a\nb\r\nc\r\n\n  d  ')).toBe('a b c d')
  })

  test('returns an em dash for blank, null and undefined input', () => {
    expect(mdText('')).toBe('—')
    expect(mdText('   \n ')).toBe('—')
    expect(mdText(null)).toBe('—')
    expect(mdText(undefined)).toBe('—')
  })

  test('leaves no unescaped markup characters for a hostile string', () => {
    const out = mdText(XSS)
    expect(out).not.toMatch(/(?<!\\)</)
    expect(out).not.toMatch(/(?<!\\)>/)
  })
})

describe('mdFence', () => {
  test('uses three backticks by default and trims trailing newlines', () => {
    expect(mdFence('a\nb\n\n')).toBe('```\na\nb\n```')
    expect(mdFence('x', 'html')).toBe('```html\nx\n```')
  })

  test('picks a fence longer than any backtick run inside', () => {
    expect(mdFence('a ``` b').startsWith('````\n')).toBe(true)
    expect(mdFence('a ```` b').startsWith('`````\n')).toBe(true)
    const text = 'x\n' + '`'.repeat(7) + '\ny'
    const out = mdFence(text)
    expect(out.startsWith('`'.repeat(8) + '\n')).toBe(true)
    expect(out.endsWith('\n' + '`'.repeat(8))).toBe(true)
  })
})

describe('shiftMarkdownHeadings', () => {
  test('moves ATX headings two levels down, capped at ######', () => {
    expect(shiftMarkdownHeadings('# A\n## B\n#### C\n###### D')).toBe('### A\n#### B\n###### C\n###### D')
    expect(shiftMarkdownHeadings('# A #')).toBe('### A')
  })

  test('leaves headings inside fenced code and non-headings alone', () => {
    expect(shiftMarkdownHeadings('```\n# in code\n```\n# out')).toBe('```\n# in code\n```\n### out')
    expect(shiftMarkdownHeadings('~~~\n# x\n~~~')).toBe('~~~\n# x\n~~~')
    expect(shiftMarkdownHeadings('#nospace\n####### seven')).toBe('#nospace\n####### seven')
  })

  test('turns Setext headings into shifted ATX headings, but not rules or list items', () => {
    expect(shiftMarkdownHeadings('Approval record\n---\nx')).toBe('#### Approval record\nx')
    expect(shiftMarkdownHeadings('Title\n===')).toBe('### Title')
    expect(shiftMarkdownHeadings('a\n\n---')).toBe('a\n\n---')
    expect(shiftMarkdownHeadings('- item\n---')).toBe('- item\n---')
  })

  test('tracks fences as CommonMark does', () => {
    // "```js" cannot close a fence, so the export closes it.
    expect(shiftMarkdownHeadings('```\n```js\nafter')).toBe('```\n```js\nafter\n```')
    // A backtick in the info string means no fence opened, so nothing is appended.
    expect(shiftMarkdownHeadings('```a`b\ntext')).toBe('```a`b\ntext')
    expect(shiftMarkdownHeadings('~~~~\n~~~\n# in\n~~~~  \n# out')).toBe('~~~~\n~~~\n# in\n~~~~  \n### out')
  })

  test('escapes HTML block starters that would run to the end of the file', () => {
    expect(shiftMarkdownHeadings('<pre>\nx')).toBe('\\<pre>\nx')
    expect(shiftMarkdownHeadings('  <SCRIPT>a')).toBe('  \\<SCRIPT>a')
    expect(shiftMarkdownHeadings('<?php\n<!X\n<![CDATA[')).toBe('\\<?php\n\\<!X\n\\<![CDATA[')
    expect(shiftMarkdownHeadings('<div>\n<prefix>')).toBe('<div>\n<prefix>')
  })

  test('closes an open fence or HTML comment so the body cannot swallow later sections', () => {
    expect(shiftMarkdownHeadings('a\n````\ncode')).toBe('a\n````\ncode\n````')
    expect(shiftMarkdownHeadings('a <!-- hide')).toBe('a <!-- hide\n\n-->')
    expect(shiftMarkdownHeadings('<!-- a --> b')).toBe('<!-- a --> b')
    const md = renderMarkdown(model({}, { documentBody: 'x\n```' }))
    expect(md).toMatch(/```\n```\n\n## Approval record/)
  })

  test('renderMarkdown shifts a MARKDOWN body so it cannot outrank the export headings', () => {
    const md = renderMarkdown(model({}, { documentBody: '# Top\n\n## Sub' }))
    expect(md).toContain('## Document\n\n### Top\n\n#### Sub\n\n## Approval record')
  })
})

describe('escapeHtml and safeUrl', () => {
  test('escapeHtml escapes the five special characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
    expect(escapeHtml('plain')).toBe('plain')
  })

  test('safeUrl keeps http, https and mailto, case-insensitively', () => {
    expect(safeUrl('http://example.com/a?b=c')).toBe('http://example.com/a?b=c')
    expect(safeUrl('https://example.com')).toBe('https://example.com')
    expect(safeUrl('mailto:a@b.co')).toBe('mailto:a@b.co')
    expect(safeUrl('HTTPS://EXAMPLE.COM')).toBe('HTTPS://EXAMPLE.COM')
    expect(safeUrl('MailTo:a@b.co')).toBe('MailTo:a@b.co')
    expect(safeUrl('  https://example.com  ')).toBe('https://example.com')
  })

  test('safeUrl rejects other schemes, relative URLs, spaces and control characters', () => {
    for (const bad of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>1</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '//evil.example/x',
      '/relative',
      'relative/path',
      '#frag',
      '',
      'https://exa mple.com',
      'https://example.com/\u0000',
      'https://example.com/\n/x',
      'https://example.com/\t/x',
      'java\tscript:alert(1)',
      'https://example.com/\u007f',
    ]) {
      expect(safeUrl(bad)).toBeNull()
    }
  })
})

describe('markdownInline', () => {
  test('escapes raw HTML', () => {
    const out = markdownInline('<script>alert(1)</script> <img src=x onerror=alert(1)>')
    expect(out).not.toContain('<script')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;script&gt;')
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  test('renders emphasis and strong', () => {
    expect(markdownInline('**b** and *i* and _j_ and __s__')).toBe('<strong>b</strong> and <em>i</em> and <em>j</em> and <strong>s</strong>')
  })

  test('renders http links with rel and drops unsafe link targets to plain text', () => {
    expect(markdownInline('[x](https://example.com/a)')).toBe('<a href="https://example.com/a" rel="noopener noreferrer">x</a>')
    expect(markdownInline('[click](javascript:alert)')).toBe('click')
    expect(markdownInline('[click](JAVASCRIPT:alert)')).toBe('click')
    expect(markdownInline('[click](data:text/html,xx)')).toBe('click')
    expect(markdownInline('[click](/relative)')).toBe('click')
  })

  test('escapes quotes in link targets so they cannot break out of the attribute', () => {
    const out = markdownInline('[x](https://a.example/"onmouseover="alert(1))')
    expect(out).not.toMatch(/href="[^"]*"[^>]*onmouseover/)
    expect(out).toContain('&quot;')
  })

  test('code spans: matching backtick runs, content escaped, no markup inside', () => {
    expect(markdownInline('`a<b`')).toBe('<code>a&lt;b</code>')
    expect(markdownInline('`` a`b ``')).toBe('<code>a`b</code>')
    expect(markdownInline('`**x**`')).toBe('<code>**x**</code>')
    expect(markdownInline('``a`b``')).toBe('<code>a`b</code>')
    // An unmatched run stays text.
    expect(markdownInline('``a`')).toBe('``a`')
    expect(markdownInline('`<script>`')).toBe('<code>&lt;script&gt;</code>')
  })
})

describe('markdownToHtml', () => {
  test('escapes raw HTML blocks and inline HTML', () => {
    const out = markdownToHtml('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\ntext <b onclick=x>y</b>')
    expect(out).not.toMatch(/<script|<img|<b /i)
    expect(out).toContain('&lt;script&gt;')
  })

  test('headings shift by two levels and cap at h6', () => {
    expect(markdownToHtml('# A')).toBe('<h3>A</h3>')
    expect(markdownToHtml('## A')).toBe('<h4>A</h4>')
    expect(markdownToHtml('### A')).toBe('<h5>A</h5>')
    expect(markdownToHtml('#### A')).toBe('<h6>A</h6>')
    expect(markdownToHtml('##### A')).toBe('<h6>A</h6>')
    expect(markdownToHtml('###### A')).toBe('<h6>A</h6>')
    expect(markdownToHtml('####### not a heading')).toBe('<p>####### not a heading</p>')
    expect(markdownToHtml('# A #')).toBe('<h3>A</h3>')
  })

  test('paragraphs join lines with <br>', () => {
    expect(markdownToHtml('a\nb\n\nc')).toBe('<p>a<br>\nb</p>\n<p>c</p>')
  })

  test('bullet and ordered lists, ordered keeps its start number', () => {
    expect(markdownToHtml('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>')
    expect(markdownToHtml('* a\n* b')).toBe('<ul><li>a</li><li>b</li></ul>')
    expect(markdownToHtml('1. a\n2. b')).toBe('<ol><li>a</li><li>b</li></ol>')
    expect(markdownToHtml('3. a\n4. b')).toBe('<ol start="3"><li>a</li><li>b</li></ol>')
    expect(markdownToHtml('- <script>x</script>')).toBe('<ul><li>&lt;script&gt;x&lt;/script&gt;</li></ul>')
  })

  test('block quotes nest and render their content', () => {
    expect(markdownToHtml('> hello\n> **w**')).toBe('<blockquote><p>hello<br>\n<strong>w</strong></p></blockquote>')
    expect(markdownToHtml('> > deep')).toBe('<blockquote><blockquote><p>deep</p></blockquote></blockquote>')
  })

  test('pipe tables render header and rows, escaping cells', () => {
    const out = markdownToHtml('| A | B |\n| --- | --- |\n| 1 | <b>2</b> |\n| x \\| y | z |')
    expect(out).toContain('<table><thead><tr><th>A</th><th>B</th></tr></thead>')
    expect(out).toContain('<td>1</td><td>&lt;b&gt;2&lt;/b&gt;</td>')
    expect(out).toContain('<td>x | y</td><td>z</td>')
    expect(out).not.toContain('<b>')
  })

  test('fenced code is escaped and kept verbatim', () => {
    expect(markdownToHtml('```\n<script>alert(1)</script>\n**x**\n```')).toBe('<pre><code>&lt;script&gt;alert(1)&lt;/script&gt;\n**x**</code></pre>')
    expect(markdownToHtml('~~~\na\n~~~\nafter')).toBe('<pre><code>a</code></pre>\n<p>after</p>')
    // Unterminated fence runs to the end without throwing.
    expect(markdownToHtml('```\n<b>')).toBe('<pre><code>&lt;b&gt;</code></pre>')
  })

  test('horizontal rules and code spans', () => {
    expect(markdownToHtml('---')).toBe('<hr>')
    expect(markdownToHtml('use `x<y` here')).toBe('<p>use <code>x&lt;y</code> here</p>')
  })

  test('javascript: links in a body become plain text', () => {
    const out = markdownToHtml('[a](javascript:alert) [b](https://ok.example)')
    expect(out).toBe('<p>a <a href="https://ok.example" rel="noopener noreferrer">b</a></p>')
    // With parentheses the link pattern does not match: the source stays as escaped text, never an href.
    expect(markdownToHtml('[a](javascript:alert(1))')).not.toMatch(/href=/i)
    expect(out).toContain('<a href="https://ok.example" rel="noopener noreferrer">b</a>')
  })

  test('http links carry rel="noopener noreferrer"', () => {
    expect(markdownToHtml('[x](http://a.example)')).toContain('rel="noopener noreferrer"')
  })

  test('deeply nested quotes stop nesting at the depth limit', () => {
    const out = markdownToHtml('>'.repeat(50) + ' x')
    expect(out.match(/<blockquote>/g)!.length).toBeLessThanOrEqual(9)
  })
})

describe('pathological inputs finish fast', () => {
  const cases: [string, string][] = [
    ['200k backticks', '`'.repeat(200_000)],
    ['200k alternating backtick runs', '`a'.repeat(100_000)],
    ['200k open brackets', '['.repeat(200_000)],
    ['200k bracket-paren pairs', '[a](b'.repeat(40_000)],
    ['500k spaces', ' '.repeat(500_000)],
    ['500k spaces then text', `${' '.repeat(500_000)}x`],
    ['50k >', '>'.repeat(50_000)],
    ['50k "> " pairs', '> '.repeat(50_000)],
    ['100k #', '#'.repeat(100_000)],
    ['100k # then space', `${'#'.repeat(100_000)} `],
    ['100k |', '|'.repeat(100_000)],
    ['table with 100k cells', `${'|a'.repeat(100_000)}\n${'|-'.repeat(100_000)}\n${'|b'.repeat(100_000)}`],
    ['100k asterisks', '*'.repeat(100_000)],
    ['100k underscores', '_'.repeat(100_000)],
    ['100k "* " items', '* a\n'.repeat(100_000)],
    ['100k "- - -"', '- '.repeat(100_000)],
    ['100k newlines', '\n'.repeat(100_000)],
  ]
  for (const [name, input] of cases) {
    test(`markdownToHtml: ${name}`, () => timed(() => markdownToHtml(input)))
    test(`markdownInline: ${name}`, () => timed(() => markdownInline(input)))
  }
  test('mdText and mdFence on long input', () => {
    timed(() => mdText('`*_'.repeat(100_000)))
    timed(() => mdFence('`'.repeat(200_000)))
    timed(() => mdFence('`a'.repeat(100_000)))
  })
  test('sanitizeHtml on long input', () => {
    timed(() => sanitizeHtml('<'.repeat(200_000)))
    timed(() => sanitizeHtml('</'.repeat(100_000)))
    timed(() => sanitizeHtml('<div>'.repeat(50_000)))
    timed(() => sanitizeHtml('<a href="' + 'x'.repeat(500_000)))
    timed(() => sanitizeHtml('</p'.repeat(100_000)))
    timed(() => markdownInline('` ' + 'a'.repeat(999_990) + '`'))
    timed(() => mdFence('`a'.repeat(500_000)))
  })
})

describe('sanitizeHtml', () => {
  test('removes dropped elements together with their content', () => {
    for (const tag of ['script', 'style', 'iframe', 'textarea', 'title', 'noscript', 'xmp', 'template', 'svg', 'math', 'form']) {
      const out = sanitizeHtml(`before<${tag}>SECRET<p>inner</p></${tag}>after`)
      expect(out).not.toContain('SECRET')
      expect(out).not.toContain(`<${tag}`)
      expect(out).toContain('before')
      expect(out).toContain('after')
    }
    expect(sanitizeHtml('a<img src=x onerror=alert(1)>b')).toBe('ab')
    expect(sanitizeHtml('a<plaintext>SECRET <b>x</b>')).not.toContain('SECRET <b>')
    expect(sanitizeHtml('a<plaintext>SECRET <b>x</b>')).not.toMatch(/<plaintext/i)
  })

  test('removes event handlers, style, class and id', () => {
    const out = sanitizeHtml('<p onclick="x()" style="color:red" class="c" id="i" onmouseover=y>t</p>')
    expect(out).toBe('<p>t</p>')
    expect(sanitizeHtml('<span ONCLICK=x STYLE=y>t</span>')).toBe('<span>t</span>')
  })

  test('keeps only http(s) and mailto hrefs, adding rel', () => {
    expect(sanitizeHtml('<a href="https://example.com/x?a=1&amp;b=2" target="_blank">l</a>')).toBe(
      '<a href="https://example.com/x?a=1&amp;b=2" rel="noopener noreferrer">l</a>',
    )
    expect(sanitizeHtml('<a href="mailto:a@b.co">m</a>')).toBe('<a href="mailto:a@b.co" rel="noopener noreferrer">m</a>')
    expect(sanitizeHtml('<a href="javascript:alert(1)">j</a>')).toBe('<a>j</a>')
    expect(sanitizeHtml('<a href="data:text/html,x">d</a>')).toBe('<a>d</a>')
    expect(sanitizeHtml('<a href="JaVaScRiPt:alert(1)">j</a>')).toBe('<a>j</a>')
    expect(sanitizeHtml('<a href="/relative">r</a>')).toBe('<a>r</a>')
    expect(sanitizeHtml('<a href="vbscript:x">v</a>')).toBe('<a>v</a>')
  })

  test('keeps numeric colspan, rowspan and ol start; drops junk values', () => {
    expect(sanitizeHtml('<table><tr><td colspan="2" rowspan="3">x</td></tr></table>')).toContain('<td colspan="2" rowspan="3">')
    expect(sanitizeHtml('<td colspan="2abc">x</td>')).toBe('<td>x</td>')
    expect(sanitizeHtml('<td colspan="0">x</td>')).toBe('<td>x</td>')
    expect(sanitizeHtml('<td colspan="99999">x</td>')).toBe('<td>x</td>')
    expect(sanitizeHtml('<td colspan="2" onclick=x>x</td>')).toBe('<td colspan="2">x</td>')
    expect(sanitizeHtml('<ol start="5"><li>a</li></ol>')).toBe('<ol start="5"><li>a</li></ol>')
    expect(sanitizeHtml('<ol start="-1"><li>a</li></ol>')).toBe('<ol><li>a</li></ol>')
    // colspan is only kept on cells.
    expect(sanitizeHtml('<p colspan="2">x</p>')).toBe('<p>x</p>')
  })

  test('removes comments, including conditional-comment tricks', () => {
    expect(sanitizeHtml('a<!-- hidden -->b')).toBe('ab')
    expect(sanitizeHtml('a<!--[if IE]><script>x</script><![endif]-->b')).not.toMatch(/<script|<!--/i)
  })

  test('unwraps unknown tags but keeps their text', () => {
    expect(sanitizeHtml('<blink>hi</blink> <custom-el foo=bar>there</custom-el>')).toBe('hi there')
    expect(sanitizeHtml('<font color=red>x</font>')).toBe('x')
    expect(sanitizeHtml('<p>a<o:p>b</o:p></p>')).not.toContain('b</o:p>')
  })

  test('cannot form a tag from text next to something removed, or leave a tag unfinished', () => {
    const cases = [
      '<<!---->meta http-equiv="refresh" content="0;url=https://evil.example/">',
      '<<x></x>img src=x onerror=alert(1)>',
      '<<!---->style>body{display:none}<<!---->/style>',
      '<<!---->script>alert(1)<<!---->/script ' + 'a'.repeat(250) + '>',
      '<p>ok</p><a href="https://x.example/' + 'x'.repeat(1000),
      '</p</p</p',
    ]
    for (const html of cases) {
      const out = sanitizeHtml(html)
      expect(out).not.toMatch(/<(meta|img|style|script)/i)
      expect(out.match(/</g)?.length ?? 0).toBe(out.match(/<\/?(p|a)( [^<>]*)?>/g)?.length ?? 0)
    }
  })

  test('balances tags and moves headings down, so the body cannot leave its wrapper', () => {
    expect(sanitizeHtml('</div><h1>A</h1><h2>Approval record</h2><s>x<table><tr><td>y')).toBe(
      '<h3>A</h3><h4>Approval record</h4><s>x<table><tr><td>y</td></tr></table></s>',
    )
    expect(sanitizeHtml('<h5>a</h5><h6>b</h6>')).toBe('<h6>a</h6><h6>b</h6>')
    expect(sanitizeHtml('<!DOCTYPE html><p>a &amp; b</p><br/>')).toBe('<p>a &amp; b</p><br>')
  })

  test('removes doctypes whole, so one cannot smuggle a tag with its attributes', () => {
    expect(sanitizeHtml('<!DOCTYPE <a href=javascript:alert(1) onmouseover=alert(2)>x')).toBe('x')
    expect(sanitizeHtml('<!doctype x <p onclick=alert(1)>y')).toBe('y')
  })

  test('re-checks attributes when balancing, never copying them as written', () => {
    expect(balanceTags('<a href="javascript:alert(1)" onclick="x">a</a>')).toBe('<a>a</a>')
    expect(balanceTags('<p onclick=alert(1)>a</p>')).toBe('<p>a</p>')
    expect(balanceTags('<a href="https://x.example/?a&amp;b">a</a>')).toBe('<a href="https://x.example/?a&amp;b" rel="noopener noreferrer">a</a>')
    expect(balanceTags('<td colspan="2" rowspan="9999">a</td>')).toBe('<td colspan="2">a</td>')
  })

  test('closes an open li/dd/dt the way a browser does, so </div> cannot reach the wrapper', () => {
    expect(sanitizeHtml('<ul><li><div><li>a</li></div><p>OUTSIDE</p></li></ul>')).toBe(
      '<ul><li><div></div></li><li>a</li><p>OUTSIDE</p></ul>',
    )
    expect(sanitizeHtml('<dl><dt><div><dd>in</dd></div><p>OUT</p>')).toBe('<dl><dt><div></div></dt><dd>in</dd><p>OUT</p></dl>')
    expect(sanitizeHtml('<ul><li><ul><li>a</li></ul></li></ul>')).toBe('<ul><li><ul><li>a</li></ul></li></ul>')
  })

  test('rejects link targets with quotes, angle brackets, backticks or backslashes', () => {
    for (const url of ['https://x"onmouseover=alert(1)', "https://x'y", 'https://x<y', 'https://x>y', 'https://x`y', 'https://x\\y']) {
      expect(safeUrl(url)).toBeNull()
    }
  })

  test('drops stray end tags that are not allowlisted, keeps allowlisted ones', () => {
    expect(sanitizeHtml('x</main></body></html>y')).toBe('xy')
    expect(sanitizeHtml('x</p>y')).toBe('xy')
    expect(sanitizeHtml('<p>a<b>b</p>c')).toBe('<p>a<b>b</b></p>c')
    expect(sanitizeHtml('<p>x</p>')).toBe('<p>x</p>')
    expect(sanitizeHtml('x</script >y')).not.toMatch(/<\/script/i)
  })

  test('keeps plain formatting tags and escapes text content', () => {
    expect(sanitizeHtml('<p>a <strong>b</strong> <em>c</em> &lt;d&gt;</p>')).toBe('<p>a <strong>b</strong> <em>c</em> &lt;d&gt;</p>')
  })

  const hostile = [
    '<script>alert(1)</script>',
    '<SCRIPT SRC=//evil></SCRIPT>',
    '<ScRiPt>alert(1)</sCrIpT>',
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<a href="jav&#x09;ascript:alert(1)">x</a>',
    '<a href="jav&#x0A;ascript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href="&#x6A;avascript&colon;alert(1)">x</a>',
    '<a href=" javascript:alert(1)">x</a>',
    '<a href=javascript:alert(1)>x</a>',
    '<svg><script>alert(1)</script></svg>',
    '<svg onload=alert(1)>',
    '<svg><style><img src=x onerror=alert(1)></style></svg>',
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
    '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;/mglyph&gt;&lt;img&Tab;src=1&Tab;onerror=alert(1)&gt;">',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    '<noscript><style></noscript><img src=x onerror=alert(1)>',
    '<textarea></textarea><img src=x onerror=alert(1)>',
    '<textarea><img src=x onerror=alert(1)></textarea>',
    '<title></title><img src=x onerror=alert(1)>',
    '<xmp><img src=x onerror=alert(1)></xmp>',
    '<iframe src="javascript:alert(1)"></iframe>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<img src=x onerror=alert(1)>',
    '<img/src=x/onerror=alert(1)>',
    '<IMG SRC="javascript:alert(1)">',
    '<body onload=alert(1)>',
    '<div onmouseover="alert(1)" style="x:expression(alert(1))">x</div>',
    '<p/onclick=alert(1)>x</p>',
    '<p onclick=alert(1) onclick=alert(2)>x</p>',
    '<form action="javascript:alert(1)"><button>x</button></form>',
    '<input onfocus=alert(1) autofocus>',
    '<object data="javascript:alert(1)"></object>',
    '<embed src="javascript:alert(1)">',
    '<template><script>alert(1)</script></template>',
    '<plaintext><script>alert(1)</script>',
    '<a href="https://ok.example" onclick="alert(1)">x</a>',
    '<a href="https://ok.example"onmouseover="alert(1)">x</a>',
    '<<script>script>alert(1)<</script>/script>',
    '<p title="x" title2=\'><script>alert(1)</script>\'>x</p>',
    '<!--><script>alert(1)</script>-->',
    '<!--x--!><script>alert(1)</script>',
    '<![CDATA[<script>alert(1)</script>]]>',
    '<?php echo 1; ?><script>alert(1)</script>',
    '<base href="javascript:/a/-alert(1)///////"><a href=x>x</a>',
    '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
    '<link rel=stylesheet href="javascript:alert(1)">',
    '<style>@import "javascript:alert(1)";</style>',
    '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
    '<a xlink:href="javascript:alert(1)">x</a>',
    '<details open ontoggle=alert(1)>x</details>',
    '<video><source onerror=alert(1)></video>',
    '<table background="javascript:alert(1)"><tr><td>x</td></tr></table>',
    '</p><script>alert(1)</script><p>',
    '</script><script>alert(1)</script>',
    '</main></body><script>alert(1)</script>',
  ]

  test('is idempotent for hostile inputs', () => {
    for (const input of hostile) {
      const once = sanitizeHtml(input)
      expect(sanitizeHtml(once)).toBe(once)
    }
  })

  test('output never contains script tags, event handlers or javascript: URLs', () => {
    for (const input of hostile) {
      const out = sanitizeHtml(input)
      expect(out).not.toMatch(/<script/i)
      expect(out).not.toMatch(/\son\w+\s*=/i)
      expect(out).not.toMatch(/javascript:/i)
      expect(out).not.toMatch(/<(img|iframe|svg|math|style|object|embed|form|input|base|meta|link|noscript|textarea|xmp|plaintext|template)[\s/>]/i)
    }
  })

  test('output contains only allowlisted tags with allowlisted attributes', () => {
    const allowed = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'small', 'mark', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'a', 'span', 'div', 'abbr'])
    for (const input of hostile) {
      const out = sanitizeHtml(input)
      for (const m of out.matchAll(/<\/?([A-Za-z][A-Za-z0-9:-]*)([^>]*)>/g)) {
        expect(allowed.has(m[1]!.toLowerCase())).toBe(true)
        expect(m[2]!.replace(/\s(href|rel|colspan|rowspan|start)="[^"]*"/g, '').replace(/\/$/, '').trim()).toBe('')
      }
    }
  })
})

describe('renderMarkdown', () => {
  test('has the sections in order', () => {
    const md = renderMarkdown(model())
    const order = ['## Details', '## Services', '## Parties', '## RACI', '## Measures', '## Document', '## Approval record']
    const positions = order.map((h) => md.indexOf(h))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(md.startsWith('# OLA-001 — Network OLA\n')).toBe(true)
    expect(md).toContain('**Version 2: Second** · Active')
  })

  test('shows the not-approved note for non-approved statuses only', () => {
    expect(renderMarkdown(model({}, { statusCode: 'DRAFT' }))).toContain('This version is draft and has not been approved.')
    expect(renderMarkdown(model({}, { statusCode: 'UNDER_REVIEW' }))).toContain('under review and has not been approved')
    expect(renderMarkdown(model({}, { statusCode: 'REJECTED' }))).toContain('has not been approved')
    for (const status of ['APPROVED', 'ACTIVE', 'SUPERSEDED', 'RETIRED']) {
      expect(renderMarkdown(model({}, { statusCode: status }))).not.toContain('not been approved')
    }
  })

  test('a version retired without ever being approved still says so', () => {
    expect(renderMarkdown(model({}, { statusCode: 'RETIRED', approvalDate: null }))).toContain('retired and has not been approved')
    expect(renderHtml(model({}, { statusCode: 'RETIRED', approvalDate: null }))).toContain('has not been approved')
  })

  test('shows the archived note', () => {
    const archived = model({ agreement: { ...model().agreement, archived: true } })
    expect(renderMarkdown(archived)).toContain('This agreement is archived.')
    expect(renderMarkdown(model())).not.toContain('is archived')
  })

  test('ends with the footer and uses the UTC stamp format only', () => {
    const md = renderMarkdown(model())
    expect(md).toContain('© 2026 UncleJS — Licensed under [AGPL-3.0-or-later](https://www.gnu.org/licenses/agpl-3.0.txt)')
    expect(md.trimEnd().endsWith('(https://www.gnu.org/licenses/agpl-3.0.txt)')).toBe(true)
    expect(md).toContain('Exported 2026-12-07 01:02:03 UTC')
    expect(md).toContain('2026-01-05 23:04:09 UTC')
    expect(md).toContain('2026-01-02')
    expect(md).not.toMatch(/\b(AM|PM)\b/)
    expect(md).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/)
  })

  test('escapes user text in every field', () => {
    const m = model(
      {
        agreement: { code: XSS, title: XSS, typeCode: 'OLA', clientName: XSS, owningTeamName: XSS, archived: false },
        services: [XSS],
        parties: [{ partyType: 'TEAM', party: XSS, roleLabel: XSS, notes: XSS }],
        raci: [{ role: XSS, target: XSS, notes: XSS }],
        measures: [{ name: XSS, fields: [['Description', XSS]], raci: [{ role: XSS, target: XSS, notes: XSS }] }],
        approvals: [{ approver: XSS, status: 'APPROVED', actionedAt: null, comment: XSS }],
      },
      { title: XSS, summaryOfChanges: XSS, formatCode: 'TEXT', documentBody: 'x' },
    )
    const md = renderMarkdown(m)
    expect(md).not.toMatch(/(?<!\\)<(script|img)/i)
    expect(md).not.toMatch(/(?<!\\)<\/script/i)
    expect(md).toContain('\\<script\\>')
    expect(md).toContain('\\<img src=x onerror=alert(2)\\>')
  })

  test('renders each body format', () => {
    expect(renderMarkdown(model({}, { formatCode: 'MARKDOWN', documentBody: '# Title\n\ntext\n\n' }))).toContain('## Document\n\n### Title\n\ntext\n\n## Approval record')
    expect(renderMarkdown(model({}, { formatCode: 'TEXT', documentBody: 'line1\nline2' }))).toContain('```text\nline1\nline2\n```')
    expect(renderMarkdown(model({}, { formatCode: 'HTML', documentBody: '<p>x</p>' }))).toContain('```html\n<p>x</p>\n```')
    expect(renderMarkdown(model({}, { documentBody: '  \n ' }))).toContain('_No document body._')
    expect(renderMarkdown(model({}, { documentBody: null }))).toContain('_No document body._')
  })

  test('a TEXT or HTML body containing ``` cannot break out of its fence', () => {
    for (const formatCode of ['TEXT', 'HTML']) {
      const body = 'a\n```\n# not heading\n<script>alert(1)</script>\n````\nb'
      const md = renderMarkdown(model({}, { formatCode, documentBody: body }))
      const doc = md.slice(md.indexOf('## Document'), md.indexOf('## Approval record'))
      const open = /\n(`{5,})(html|text)\n/.exec(doc)
      expect(open).not.toBeNull()
      const fence = open![1]!
      // The fence appears exactly twice: opening and closing.
      expect(doc.split(fence).length - 1).toBe(2)
      expect(fence.length).toBeGreaterThan(4)
    }
  })

  test('empty sections say so', () => {
    const md = renderMarkdown(model({ services: [], parties: [], raci: [], measures: [], approvals: [] }))
    expect(md).toContain('_No approvals recorded._')
    expect((md.match(/_None\._/g) ?? []).length).toBe(4)
  })

  test('omits measure fields that are null', () => {
    const md = renderMarkdown(model())
    expect(md).toContain('| Target | 99.9 |')
    expect(md).not.toContain('| Formula |')
  })

  test('table cells cannot be broken by pipes or newlines', () => {
    const md = renderMarkdown(model({ parties: [{ partyType: 'TEAM', party: 'a|b\nc', roleLabel: 'r', notes: null }] }))
    expect(md).toContain('| Team | a\\|b c | r | — |')
  })
})

describe('renderHtml', () => {
  test('is a complete document with the CSP meta and the footer', () => {
    const html = renderHtml(model())
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${HTML_EXPORT_CSP}">`)
    expect(HTML_EXPORT_CSP).toContain("default-src 'none'")
    expect(html).toContain('© 2026 UncleJS — Licensed under <a href="https://www.gnu.org/licenses/agpl-3.0.txt" rel="noopener noreferrer">AGPL-3.0-or-later</a>')
    expect(html).toContain('Exported 2026-12-07 01:02:03 UTC from the Agreement Repository.')
    expect(html).toContain('2026-01-05 23:04:09 UTC')
    expect(html).not.toMatch(/\b(AM|PM)\b/)
    expect(html).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/)
    expect(html).not.toMatch(/<script/i)
  })

  test('has the sections in order', () => {
    const html = renderHtml(model())
    const order = ['<h2>Details</h2>', '<h2>Services</h2>', '<h2>Parties</h2>', '<h2>RACI</h2>', '<h2>Measures</h2>', '<h2>Document</h2>', '<h2>Approval record</h2>']
    const positions = order.map((h) => html.indexOf(h))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  test('not-approved and archived notes', () => {
    expect(renderHtml(model({}, { statusCode: 'DRAFT' }))).toContain('This version is draft and has not been approved.')
    expect(renderHtml(model({}, { statusCode: 'ACTIVE' }))).not.toContain('not been approved')
    expect(renderHtml(model({ agreement: { ...model().agreement, archived: true } }))).toContain('This agreement is archived.')
  })

  test('escapes user text in every field', () => {
    const m = model(
      {
        agreement: { code: XSS, title: XSS, typeCode: 'OLA', clientName: XSS, owningTeamName: XSS, archived: false },
        services: [XSS],
        parties: [{ partyType: 'TEAM', party: XSS, roleLabel: XSS, notes: XSS }],
        raci: [{ role: XSS, target: XSS, notes: XSS }],
        measures: [{ name: XSS, fields: [['Description', XSS]], raci: [{ role: XSS, target: XSS, notes: XSS }] }],
        approvals: [{ approver: XSS, status: 'APPROVED', actionedAt: null, comment: XSS }],
      },
      { title: XSS, summaryOfChanges: XSS, formatCode: 'TEXT', documentBody: XSS },
    )
    const html = renderHtml(m)
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<img/i)
    expect(html).not.toMatch(/"><img/i)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&gt;&lt;img src=x onerror=alert(2)&gt;')
    // The <title> is escaped too.
    const title = /<title>(.*?)<\/title>/s.exec(html)![1]!
    expect(title).not.toContain('<')
  })

  test('renders a MARKDOWN body with the markdown renderer', () => {
    const html = renderHtml(model({}, { formatCode: 'MARKDOWN', documentBody: '# H\n\n**b** <script>x</script> [l](javascript:alert)' }))
    expect(html).toContain('<h3>H</h3>')
    expect(html).toContain('<strong>b</strong>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toMatch(/javascript:/i)
    expect(html).toContain('<p><strong>b</strong> &lt;script&gt;x&lt;/script&gt; l</p>')
    expect(html).toContain('<section class="document">')
  })

  test('sanitises an HTML body', () => {
    const html = renderHtml(model({}, { formatCode: 'HTML', documentBody: '<p onclick=x>hi</p><script>alert(1)</script><a href="javascript:alert(1)">j</a></main></body>' }))
    expect(html).toContain('<section class="document"><p>hi</p><a>j</a></section>')
    expect(html).not.toMatch(/<script|onclick|javascript:/i)
    // Only the document's own structural tags remain.
    expect(html.match(/<\/main>/g)!.length).toBe(1)
    expect(html.match(/<\/body>/g)!.length).toBe(1)
  })

  test('a TEXT body is preformatted and escaped', () => {
    const html = renderHtml(model({}, { formatCode: 'TEXT', documentBody: 'a <b> & c\nd' }))
    expect(html).toContain('<pre>a &lt;b&gt; &amp; c\nd</pre>')
  })

  test('empty body, empty sections', () => {
    const html = renderHtml(model({ services: [], parties: [], raci: [], measures: [], approvals: [] }, { documentBody: '' }))
    expect(html).toContain('No document body.')
    expect(html).toContain('No approvals recorded.')
    expect((html.match(/<p class="none">None\.<\/p>/g) ?? []).length).toBe(4)
  })

  test('blank values show an em dash and measure fields with null are omitted', () => {
    const html = renderHtml(model())
    expect(html).toContain('<span class="none">—</span>')
    expect(html).toContain('<th scope="row">Target</th><td>99.9</td>')
    expect(html).not.toContain('<th scope="row">Formula</th>')
  })
})
