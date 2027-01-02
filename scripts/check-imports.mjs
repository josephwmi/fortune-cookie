#!/usr/bin/env node
// Fail when app code uses a Zepp OS API without importing it from the right
// @zos/* module. The watch runtime only provides the module bindings a file
// imports; a bare call such as statAssetsSync throws at runtime and is easy to
// miss in the Node checks, because those provide the APIs as test globals.
//
//   node scripts/check-imports.mjs
//
// The API table lists the exports of the @zos/* modules this app uses. Add the
// module here when the app starts importing a new one.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const ZOS_APIS = {
  fs: [
    'closeSync',
    'mkdirSync',
    'O_APPEND',
    'O_CREAT',
    'O_EXCL',
    'O_RDONLY',
    'O_RDWR',
    'O_TRUNC',
    'O_WRONLY',
    'openAssetsSync',
    'openSync',
    'readdirSync',
    'readFileSync',
    'readSync',
    'renameSync',
    'rmSync',
    'statAssetsSync',
    'statSync',
    'writeFileSync',
    'writeSync',
  ],
  ui: [
    'addEventListener',
    'addLayoutChild',
    'align',
    'anim_status',
    'ARC',
    'BUTTON',
    'Buzzer',
    'CANVAS',
    'CHECKBOX_GROUP',
    'CIRCLE',
    'createDialog',
    'createWidget',
    'CYCLE_IMAGE_TEXT_LIST',
    'CYCLE_LIST',
    'data_type',
    'deleteWidget',
    'DIALOG',
    'edit_widget_group_type',
    'event',
    'FILL_RECT',
    'getAppWidgetSize',
    'getId',
    'getImageInfo',
    'getProperty',
    'getRtlLayout',
    'gettersetter',
    'getTextLayout',
    'getType',
    'GRADIENT_POLYLINE',
    'GROUP',
    'HISTOGRAM',
    'IMG',
    'IMG_ANIM',
    'inputType',
    'keyboard',
    'KEYBOARD',
    'openInspector',
    'PAGE_INDICATOR',
    'PAGE_SCROLLBAR',
    'PICK_DATE',
    'PICKER',
    'prop',
    'QRCODE',
    'RADIO_GROUP',
    'redraw',
    'relayoutRtl',
    'removeEventListener',
    'removeLayoutChild',
    'SCROLL_LIST',
    'setAlpha',
    'setAppWidgetSize',
    'setEnable',
    'setLayoutParent',
    'setProperty',
    'setStatusBarVisible',
    'SLIDE_SWITCH',
    'sport_data',
    'SPORT_DATA',
    'STROKE_RECT',
    'SYSTEM_KEYBOARD',
    'TEXT',
    'text_style',
    'TIME_PICKER',
    'updateLayout',
    'updateLayoutStyle',
    'updateStatusBarTitle',
    'VIEW_CONTAINER',
    'VIRTUAL_CONTAINER',
    'widget',
    'widgetAnimations',
  ],
  device: ['getDeviceInfo', 'getDiskInfo', 'SCREEN_SHAPE_ROUND', 'SCREEN_SHAPE_SQUARE'],
  interaction: [
    'createModal',
    'GESTURE_DOWN',
    'GESTURE_LEFT',
    'GESTURE_RIGHT',
    'GESTURE_UP',
    'KEY_BACK',
    'KEY_DOWN',
    'KEY_EVENT_CLICK',
    'KEY_EVENT_DOUBLE_CLICK',
    'KEY_EVENT_LONG_PRESS',
    'KEY_EVENT_PRESS',
    'KEY_EVENT_RELEASE',
    'KEY_HOME',
    'KEY_SELECT',
    'KEY_SHORTCUT',
    'KEY_UP',
    'MODAL_CANCEL',
    'MODAL_CONFIRM',
    'offDigitalCrown',
    'offGesture',
    'offKey',
    'offWristMotion',
    'onDigitalCrown',
    'onGesture',
    'onKey',
    'onWristMotion',
    'showToast',
    'WRIST_MOTION_FLIP',
    'WRIST_MOTION_LIFT',
    'WRIST_MOTION_LOWER',
  ],
  i18n: ['getText'],
  router: [
    'back',
    'checkSystemApp',
    'clearLaunchAppTimeout',
    'exit',
    'getAppIdByName',
    'home',
    'launchApp',
    'push',
    'replace',
    'setLaunchAppTimeout',
  ],
  storage: [
    'localStorage',
    'LocalStorage',
    'sessionStorage',
    'SessionStorage',
    'ShareLocalStorage',
    'ShareTypedStorage',
    'TypedStorage',
  ],
  sensor: [
    'Accelerometer',
    'Barometer',
    'Battery',
    'BloodOxygen',
    'BodyTemperature',
    'Buzzer',
    'Calorie',
    'checkSensor',
    'Compass',
    'Distance',
    'FatBurning',
    'FREQ_MODE_HIGH',
    'FREQ_MODE_LOW',
    'FREQ_MODE_NORMAL',
    'Geolocation',
    'Gyroscope',
    'HeartRate',
    'Pai',
    'Screen',
    'Sleep',
    'Stand',
    'Step',
    'Stress',
    'SystemSounds',
    'Time',
    'TIME_HOUR_FORMAT_12',
    'TIME_HOUR_FORMAT_24',
    'Vibrator',
    'Wear',
    'Weather',
    'Workout',
    'WorldClock',
  ],
  display: [
    'getAutoBrightness',
    'getBrightness',
    'getSettings',
    'pauseDropWristScreenOff',
    'pausePalmScreenOff',
    'resetDropWristScreenOff',
    'resetPageBrightTime',
    'resetPalmScreenOff',
    'setAutoBrightness',
    'setBrightness',
    'setPageBrightTime',
    'setScreenOff',
    'setWakeUpRelaunch',
  ],
}

const API_MODULES = new Map()
for (const [moduleName, names] of Object.entries(ZOS_APIS)) {
  for (const name of names) {
    const list = API_MODULES.get(name) || []
    list.push('@zos/' + moduleName)
    API_MODULES.set(name, list)
  }
}

const IDENTIFIER = '[A-Za-z_$][\\w$]*'
const IDENTIFIER_RE = new RegExp('^' + IDENTIFIER + '$')
const REGEX_AFTER_CHAR = new Set('([{,;:?=!&|+-*%^~<>'.split(''))
const REGEX_AFTER_WORD = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'case',
  'delete',
  'void',
  'throw',
  'new',
  'yield',
  'await',
  'else',
  'do',
])

function fail(message) {
  console.error('imports check FAILED: ' + message)
  process.exit(1)
}

function isZosModule(moduleName) {
  return moduleName.startsWith('@zos/')
}

function sourceFiles() {
  const files = []
  const app = path.join(root, 'app.js')
  if (fs.existsSync(app)) files.push(app)
  for (const dir of ['page', 'secondary-widget']) {
    const full = path.join(root, dir)
    if (!fs.existsSync(full)) continue
    const stack = [full]
    while (stack.length > 0) {
      const current = stack.pop()
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const target = path.join(current, entry.name)
        if (entry.isDirectory()) stack.push(target)
        else if (entry.isFile() && entry.name.endsWith('.js')) files.push(target)
      }
    }
  }
  return files.sort()
}

// Blank comments and, when blankStrings is true, string literals. The result
// has the same length and newlines as the source, so token positions still
// give the right line number. Code inside template literal ${...} expressions
// stays visible. When blankStrings is false, only comments are blanked.
function blankSource(text, blankStrings) {
  const out = text.split('')
  const blank = (from, to) => {
    for (let j = from; j < to; j++) {
      if (out[j] !== '\n' && out[j] !== '\r') out[j] = ' '
    }
  }
  let i = 0
  let prev = ''
  let lastWord = ''
  const templates = []

  const inTemplateText = () => templates.length > 0 && !templates[templates.length - 1].inExpr

  while (i < text.length) {
    if (inTemplateText()) {
      const template = templates[templates.length - 1]
      const c = text[i]
      if (c === '\\') {
        const start = i
        i = Math.min(text.length, i + 2)
        if (blankStrings) blank(start, i)
        continue
      }
      if (c === '`') {
        const start = i
        i += 1
        if (blankStrings) blank(start, i)
        templates.pop()
        prev = '`'
        lastWord = ''
        continue
      }
      if (c === '$' && text[i + 1] === '{') {
        const start = i
        i += 2
        if (blankStrings) blank(start, start + 1)
        template.inExpr = true
        template.braceDepth = 0
        prev = '{'
        lastWord = ''
        continue
      }
      if (blankStrings && c !== '\n' && c !== '\r') out[i] = ' '
      i += 1
      continue
    }

    const c = text[i]
    const next = text[i + 1]
    if (c === '/' && next === '/') {
      const start = i
      i += 2
      while (i < text.length && text[i] !== '\n') i += 1
      blank(start, i)
      continue
    }
    if (c === '/' && next === '*') {
      const start = i
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i = Math.min(text.length, i + 2)
      blank(start, i)
      continue
    }
    if (c === "'" || c === '"') {
      const start = i
      i += 1
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2
          continue
        }
        if (text[i] === c) {
          i += 1
          break
        }
        i += 1
      }
      if (blankStrings) blank(start, i)
      prev = '"'
      lastWord = ''
      continue
    }
    if (c === '`') {
      const start = i
      i += 1
      if (blankStrings) blank(start, i)
      templates.push({ inExpr: false, braceDepth: 0 })
      prev = '`'
      lastWord = ''
      continue
    }
    if (c === '/') {
      const regexAllowed =
        prev === '' || REGEX_AFTER_CHAR.has(prev) || REGEX_AFTER_WORD.has(lastWord)
      if (regexAllowed) {
        const start = i
        i += 1
        let inClass = false
        while (i < text.length) {
          const ch = text[i]
          if (ch === '\\') {
            i += 2
            continue
          }
          if (ch === '[') inClass = true
          else if (ch === ']') inClass = false
          else if (ch === '/' && !inClass) {
            i += 1
            break
          } else if (ch === '\n' || ch === '\r') {
            break
          }
          i += 1
        }
        while (i < text.length && /[A-Za-z]/.test(text[i])) i += 1
        if (blankStrings) blank(start, i)
        prev = '/'
        lastWord = ''
        continue
      }
      i += 1
      prev = '/'
      lastWord = ''
      continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      const start = i
      while (i < text.length && /[A-Za-z0-9_$]/.test(text[i])) i += 1
      lastWord = text.slice(start, i)
      prev = text[i - 1]
      continue
    }
    if (c === '{') {
      if (templates.length > 0 && templates[templates.length - 1].inExpr) {
        templates[templates.length - 1].braceDepth += 1
      }
      prev = '{'
      lastWord = ''
      i += 1
      continue
    }
    if (c === '}') {
      if (templates.length > 0 && templates[templates.length - 1].inExpr) {
        const template = templates[templates.length - 1]
        if (template.braceDepth === 0) {
          template.inExpr = false
          prev = '}'
          lastWord = ''
          i += 1
          continue
        }
        template.braceDepth -= 1
      }
      prev = '}'
      lastWord = ''
      i += 1
      continue
    }
    if (!/\s/.test(c)) {
      prev = c
      lastWord = ''
    }
    i += 1
  }
  return out.join('')
}

function addImportBinding(imports, local, moduleName, imported, kind, pos) {
  if (!IDENTIFIER_RE.test(local)) return
  const binding = { module: moduleName, imported, kind }
  if (kind === 'named') binding.pos = pos
  imports.set(local, binding)
}

function parseImportClause(clause, moduleName, imports, clauseStart) {
  const text = clause.trim()
  if (!text) return
  const braces = text.match(/\{([\s\S]*?)\}/)
  if (braces) {
    const inner = braces[1]
    const innerStart = clauseStart + clause.indexOf('{') + 1
    const specRe = /([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?/g
    let spec
    while ((spec = specRe.exec(inner)) !== null) {
      const imported = spec[1]
      const local = spec[2] || spec[1]
      addImportBinding(imports, local, moduleName, imported, 'named', innerStart + spec.index)
    }
    const before = text.slice(0, braces.index).replace(/,\s*$/, '').trim()
    if (IDENTIFIER_RE.test(before)) {
      addImportBinding(imports, before, moduleName, 'default', 'default')
    }
    return
  }
  const namespace = text.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/)
  if (namespace) {
    addImportBinding(imports, namespace[1], moduleName, '*', 'namespace')
    return
  }
  if (IDENTIFIER_RE.test(text)) {
    addImportBinding(imports, text, moduleName, 'default', 'default')
  }
}

// Find real import declarations in the comment/string-blanked code, then read
// the module path from the comment-blanked source. A commented-out or quoted
// "import" is not a declaration.
function parseImports(source, code) {
  const imports = new Map()
  const spans = []
  const importRe = /\bimport\b/g
  let match
  while ((match = importRe.exec(code)) !== null) {
    let before = match.index - 1
    while (before >= 0 && /\s/.test(code[before])) before -= 1
    if (before >= 0 && code[before] === '.') continue
    let pos = match.index + match[0].length
    while (pos < code.length && /\s/.test(code[pos])) pos += 1
    if (code[pos] === '(') continue

    const fromRe = /\bfrom\b/g
    fromRe.lastIndex = pos
    const fromMatch = fromRe.exec(code)
    if (!fromMatch) continue
    const clause = code.slice(pos, fromMatch.index)
    if (clause.indexOf(';') >= 0) continue

    let quotePos = fromMatch.index + fromMatch[0].length
    while (quotePos < source.length && /\s/.test(source[quotePos])) quotePos += 1
    const quote = source[quotePos]
    if (quote !== "'" && quote !== '"') continue
    let end = quotePos + 1
    while (end < source.length && source[end] !== quote) {
      if (source[end] === '\\') end += 1
      end += 1
    }
    if (source[end] !== quote) continue
    const moduleName = source.slice(quotePos + 1, end)
    const statementEnd = end + 1
    spans.push([match.index, statementEnd])
    parseImportClause(clause, moduleName, imports, pos)
    importRe.lastIndex = statementEnd
  }
  return { imports, spans }
}

function readIdentifier(text, pos) {
  let i = pos
  while (i < text.length && /\s/.test(text[i])) i += 1
  if (i >= text.length || !/[A-Za-z_$]/.test(text[i])) return ''
  let end = i + 1
  while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end += 1
  return text.slice(i, end)
}

function namespaceMemberAt(code, withStrings, pos) {
  let memberPos = -1
  if (code[pos] === '.') memberPos = pos + 1
  else if (code[pos] === '?' && code[pos + 1] === '.') memberPos = pos + 2
  else if (code[pos] === '[') memberPos = pos
  if (memberPos < 0) return ''
  if (code[memberPos] !== '[') return readIdentifier(code, memberPos)

  let keyStart = memberPos + 1
  while (keyStart < withStrings.length && /\s/.test(withStrings[keyStart])) keyStart += 1
  const quote = withStrings[keyStart]
  if (quote !== "'" && quote !== '"' && quote !== '`') return ''
  let keyEnd = keyStart + 1
  while (keyEnd < withStrings.length && withStrings[keyEnd] !== quote) {
    if (withStrings[keyEnd] === '\\') return ''
    if (quote !== '`' && (withStrings[keyEnd] === '\n' || withStrings[keyEnd] === '\r')) return ''
    keyEnd += 1
  }
  if (withStrings[keyEnd] !== quote) return ''
  let close = keyEnd + 1
  while (close < code.length && /\s/.test(code[close])) close += 1
  if (code[close] !== ']') return ''
  const key = withStrings.slice(keyStart + 1, keyEnd)
  return IDENTIFIER_RE.test(key) ? key : ''
}

function bracePairs(code) {
  const stack = []
  const pairs = []
  const closeByOpen = new Map()
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '{') stack.push(i)
    else if (code[i] === '}') {
      const open = stack.pop()
      if (open !== undefined) {
        pairs.push({ start: open, end: i })
        closeByOpen.set(open, i)
      }
    }
  }
  return { pairs, closeByOpen }
}

function enclosingRange(pos, pairs, codeLength) {
  let best = null
  for (const pair of pairs) {
    if (pair.start < pos && pos < pair.end) {
      if (!best || pair.end - pair.start < best.end - best.start) best = pair
    }
  }
  return best ? [best.start, best.end] : [0, codeLength]
}

function matchingOpenParen(code, closeIndex) {
  let depth = 0
  for (let i = closeIndex; i >= 0; i--) {
    if (code[i] === ')') depth += 1
    else if (code[i] === '(') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function expressionEnd(code, pos) {
  let depth = 0
  for (let i = pos; i < code.length; i++) {
    const c = code[i]
    if (c === '(' || c === '[' || c === '{') depth += 1
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return i
      depth -= 1
    } else if ((c === ',' || c === ';') && depth === 0) {
      return i
    }
  }
  return code.length
}

function addParamNames(locals, paramsText, start, end) {
  for (const raw of paramsText.split(',')) {
    const name = raw.trim().replace(/=.*$/, '').trim()
    if (!IDENTIFIER_RE.test(name)) continue
    const ranges = locals.get(name) || []
    ranges.push({ start, end })
    locals.set(name, ranges)
  }
}

function destructuredBindings(text) {
  const bindings = []
  for (const raw of text.split(',')) {
    const part = raw.trim()
    if (!part) continue
    if (part.startsWith('...')) {
      const local = part.slice(3).trim()
      if (IDENTIFIER_RE.test(local)) bindings.push({ key: null, local })
      continue
    }
    const colon = part.indexOf(':')
    const key = (colon >= 0 ? part.slice(0, colon) : part.split('=')[0]).trim()
    const local = (colon >= 0 ? part.slice(colon + 1) : part).trim().split('=')[0].trim()
    if (IDENTIFIER_RE.test(key) && IDENTIFIER_RE.test(local)) {
      bindings.push({ key, local })
    }
  }
  return bindings
}

function isShadowed(locals, name, index) {
  const ranges = locals.get(name)
  return Boolean(ranges && ranges.some((range) => index >= range.start && index <= range.end))
}

// Collect local names with the source range where each name is in scope.
// Function parameters count only inside their own body, so a parameter named
// "event" does not hide a missing @zos/ui import elsewhere in the file.
function collectLocals(code) {
  const locals = new Map()
  const { pairs, closeByOpen } = bracePairs(code)
  const addRange = (name, start, end) => {
    const ranges = locals.get(name) || []
    ranges.push({ start, end })
    locals.set(name, ranges)
  }
  const declRe = /\b(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g
  let match
  while ((match = declRe.exec(code)) !== null) {
    const range = enclosingRange(match.index, pairs, code.length)
    addRange(match[1], range[0], range[1])
  }

  const destructRe = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=/g
  while ((match = destructRe.exec(code)) !== null) {
    const range = enclosingRange(match.index, pairs, code.length)
    for (const { local } of destructuredBindings(match[1])) {
      addRange(local, range[0], range[1])
    }
  }

  const catchRe = /\bcatch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g
  while ((match = catchRe.exec(code)) !== null) {
    let body = match.index + match[0].length
    while (body < code.length && /\s/.test(code[body])) body += 1
    if (code[body] !== '{') continue
    const close = closeByOpen.get(body)
    if (close === undefined) continue
    addRange(match[1], match.index, close)
  }

  const functionRe = /\bfunction\b\s*[A-Za-z_$]*\s*\(/g
  while ((match = functionRe.exec(code)) !== null) {
    const openParen = match.index + match[0].length - 1
    let closeParen = openParen + 1
    let depth = 1
    while (closeParen < code.length && depth > 0) {
      if (code[closeParen] === '(') depth += 1
      else if (code[closeParen] === ')') depth -= 1
      closeParen += 1
    }
    closeParen -= 1
    if (depth !== 0) continue
    let body = closeParen + 1
    while (body < code.length && /\s/.test(code[body])) body += 1
    if (code[body] !== '{') continue
    const close = closeByOpen.get(body)
    if (close === undefined) continue
    addParamNames(locals, code.slice(openParen + 1, closeParen), openParen + 1, close)
  }

  const arrowRe = /=>/g
  while ((match = arrowRe.exec(code)) !== null) {
    const arrow = match.index
    let p = arrow - 1
    while (p >= 0 && /\s/.test(code[p])) p -= 1
    let paramsText = ''
    let paramStart = arrow
    if (p >= 0 && code[p] === ')') {
      const openParen = matchingOpenParen(code, p)
      if (openParen < 0) continue
      paramsText = code.slice(openParen + 1, p)
      paramStart = openParen + 1
    } else if (p >= 0 && /[A-Za-z0-9_$]/.test(code[p])) {
      let start = p
      while (start > 0 && /[A-Za-z0-9_$]/.test(code[start - 1])) start -= 1
      const name = code.slice(start, p + 1)
      if (IDENTIFIER_RE.test(name)) {
        paramsText = name
        paramStart = start
      }
    }
    if (!paramsText) continue
    let body = arrow + 2
    while (body < code.length && /\s/.test(code[body])) body += 1
    let end
    if (code[body] === '{') {
      const close = closeByOpen.get(body)
      if (close === undefined) continue
      end = close
    } else {
      end = expressionEnd(code, body)
    }
    addParamNames(locals, paramsText, paramStart, end)
  }
  return locals
}

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index; i++) if (text[i] === '\n') line++
  return line
}

function addProblem(problems, label, code, index, message) {
  problems.push(label + ':' + lineAt(code, index) + ' ' + message)
}

const problems = []
const files = sourceFiles()
if (files.length === 0) fail('no app source files found')

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8')
  const code = blankSource(source, true)
  const noComments = blankSource(source, false)
  const { imports, spans } = parseImports(noComments, code)
  const locals = collectLocals(code)
  const label = path.relative(root, file)

  for (const binding of imports.values()) {
    if (binding.kind !== 'named' || !isZosModule(binding.module)) continue
    const modules = API_MODULES.get(binding.imported)
    if (!modules || modules.includes(binding.module)) continue
    addProblem(
      problems,
      label,
      code,
      binding.pos,
      'imports ' +
        binding.imported +
        ' from ' +
        binding.module +
        ' but ' +
        binding.imported +
        ' belongs to ' +
        modules.join(' or ')
    )
  }

  const namespaceDestructureRe =
    /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*([A-Za-z_$][\w$]*)/g
  let destructure
  while ((destructure = namespaceDestructureRe.exec(code)) !== null) {
    const namespaceName = destructure[2]
    const binding = imports.get(namespaceName)
    if (!binding || binding.kind !== 'namespace' || !isZosModule(binding.module)) continue
    if (isShadowed(locals, namespaceName, destructure.index)) continue
    for (const { key } of destructuredBindings(destructure[1])) {
      if (!key) continue
      const modules = API_MODULES.get(key)
      if (!modules || modules.includes(binding.module)) continue
      addProblem(
        problems,
        label,
        code,
        destructure.index,
        'uses ' +
          namespaceName +
          '.' +
          key +
          ' but ' +
          namespaceName +
          ' is imported from ' +
          binding.module +
          ' and ' +
          key +
          ' belongs to ' +
          modules.join(' or ')
      )
    }
  }

  const tokenRe = /[A-Za-z_$][\w$]*/g
  let match
  while ((match = tokenRe.exec(code)) !== null) {
    const name = match[0]
    const index = match.index
    if (spans.some(([start, end]) => index >= start && index < end)) continue
    if (isShadowed(locals, name, index)) continue

    let before = index - 1
    while (before >= 0 && /\s/.test(code[before])) before -= 1
    if (before >= 0 && code[before] === '.') continue

    let after = index + name.length
    while (after < code.length && /\s/.test(code[after])) after += 1
    if (code[after] === ':') {
      let keyBefore = index - 1
      while (keyBefore >= 0 && /\s/.test(code[keyBefore])) keyBefore -= 1
      if (keyBefore < 0 || code[keyBefore] === '{' || code[keyBefore] === ',') continue
    }

    const binding = imports.get(name)
    if (binding && binding.kind === 'namespace') {
      if (isZosModule(binding.module)) {
        const member = namespaceMemberAt(code, noComments, after)
        const memberModules = member && API_MODULES.get(member)
        if (memberModules && !memberModules.includes(binding.module)) {
          addProblem(
            problems,
            label,
            code,
            index,
            'uses ' +
              name +
              '.' +
              member +
              ' but ' +
              name +
              ' is imported from ' +
              binding.module +
              ' and ' +
              member +
              ' belongs to ' +
              memberModules.join(' or ')
          )
        }
      }
      continue
    }

    if (binding) continue

    const modules = API_MODULES.get(name)
    if (!modules) continue
    addProblem(
      problems,
      label,
      code,
      index,
      'uses ' + name + ' (' + modules.join(' or ') + ') without importing it'
    )
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error('  ' + problem)
  fail(problems.length + ' Zepp OS API import problem(s)')
}

console.log('imports check ok: ' + files.length + ' files, every @zos/* API use is imported')
