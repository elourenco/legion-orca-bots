const maxBytes = 256 * 1024
const maxDistance = 64
const gapBudget = 128 * 1024
const comparisonBudget = 512 * 1024
const encoder = new TextEncoder()

const lines = text => text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+/g) ?? []
// Apostrophes within Portuguese words stay attached. Punctuation and whitespace
// are compared separately, and all tokens retain their original spelling.
const words = text => text.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*|\s+|[^]/gu) ?? []

function uniquePositions(tokens, start, end) {
  const positions = new Map()
  for (let index = start; index < end; index++) {
    const token = tokens[index]
    positions.set(token, positions.has(token) ? -1 : index)
  }
  return positions
}

// Anchor unique tokens in document order. The longest increasing subsequence
// keeps moved text out of the equal runs and handles inserted blocks in O(n log n).
function anchors(before, after, left, right) {
  const positions = uniquePositions(after, right.start, right.end)
  const tails = []
  for (const [token, x] of uniquePositions(before, left.start, left.end)) {
    const y = positions.get(token)
    if (x === -1 || y === undefined || y === -1) continue
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (tails[middle].y < y) low = middle + 1
      else high = middle
    }
    tails[low] = { x, y, previous: tails[low - 1] }
  }
  const ordered = []
  for (let anchor = tails.at(-1); anchor; anchor = anchor.previous) ordered.push(anchor)
  return ordered.reverse()
}

const followsInsertion = (row, lane) =>
  lane === 0 || (lane < row.length && row[lane - 1] < row[lane])

function matchedRuns(trace, x, y) {
  const runs = []
  for (let distance = trace.length; distance > 0; distance--) {
    const previous = trace[distance - 1]
    const lane = (distance + x - y) / 2
    const insertion = followsInsertion(previous, lane)
    const previousX = previous[insertion ? lane : lane - 1]
    const previousY = previousX - (x - y + (insertion ? 1 : -1))
    const startX = previousX + (insertion ? 0 : 1)
    const startY = previousY + (insertion ? 1 : 0)
    if (startX < x) runs.push({ x: startX, y: startY, length: x - startX })
    x = previousX
    y = previousY
  }
  if (x > 0) runs.push({ x: 0, y: 0, length: x })
  return runs.reverse()
}

// Myers search on one unmatched gap. Both the trace size and work across the
// entire document are bounded. A gap that exhausts either budget stays a replacement.
function searchGap(before, after, left, right, budget) {
  const width = left.end - left.start
  const height = right.end - right.start
  if (!width || !height) return []
  if (Math.abs(width - height) > maxDistance || budget.remaining <= 0) return null
  const budgetFloor = Math.max(0, budget.remaining - gapBudget)
  const trace = []
  for (let distance = 0; distance <= maxDistance; distance++) {
    const previous = trace.at(-1)
    const current = new Int32Array(distance + 1)
    for (let lane = 0; lane <= distance; lane++) {
      const diagonal = 2 * lane - distance
      let x = 0
      if (distance) x = followsInsertion(previous, lane) ? previous[lane] : previous[lane - 1] + 1
      let y = x - diagonal
      if (--budget.remaining < budgetFloor) return null
      while (x < width && y < height && before[left.start + x] === after[right.start + y]) {
        if (--budget.remaining < budgetFloor) return null
        x++
        y++
      }
      if (x === width && y === height) return matchedRuns(trace, x, y)
      current[lane] = x
    }
    trace.push(current)
  }
  return null
}

function commonEdges(before, after, left, right) {
  let head = 0
  while (left.start + head < left.end && right.start + head < right.end &&
    before[left.start + head] === after[right.start + head]) head++
  let tail = 0
  while (left.end - tail > left.start + head && right.end - tail > right.start + head &&
    before[left.end - tail - 1] === after[right.end - tail - 1]) tail++
  return { head, tail }
}

// In short phrases, matching a conjunction and two spaces can hide the
// unchanged noun. Weight by word length, under the same global work limit.
function phraseMatches(before, after, left, right, budget) {
  const width = left.end - left.start
  const height = right.end - right.start
  const cost = (width + 1) * (height + 1)
  if (!width || !height || cost > 4096 || cost > budget.remaining) return null
  budget.remaining -= cost
  const scores = new Uint32Array(cost)
  const stride = height + 1
  for (let x = width - 1; x >= 0; x--) {
    const token = before[left.start + x]
    const weight = /^\s+$/u.test(token) ? 1 : 2 * token.length
    for (let y = height - 1; y >= 0; y--) {
      const i = x * stride + y
      scores[i] = token === after[right.start + y] ? scores[i + stride + 1] + weight :
        Math.max(scores[i + stride], scores[i + 1])
    }
  }
  const runs = []
  for (let x = 0, y = 0; x < width && y < height;) {
    const i = x * stride + y
    if (before[left.start + x] === after[right.start + y]) {
      runs.push({x, y, length: 1})
      x++
      y++
    } else if (scores[i + stride] >= scores[i + 1]) x++
    else y++
  }
  return runs
}

function align(before, after, budget, equal, replace, preferShortest = false) {
  const wholeLeft = { start: 0, end: before.length }
  const wholeRight = { start: 0, end: after.length }
  const outer = commonEdges(before, after, wholeLeft, wholeRight)
  const endX = before.length - outer.tail
  const endY = after.length - outer.tail
  let x = outer.head
  let y = outer.head
  equal(0, x)

  function emitMatches(left, right, runs) {
    for (const run of runs) {
      const startX = left.start + run.x
      const startY = right.start + run.y
      replace(x, startX, y, startY)
      equal(startX, startX + run.length)
      x = startX + run.length
      y = startY + run.length
    }
    replace(x, left.end, y, right.end)
  }

  function gap(nextX, nextY, search = true) {
    const { head, tail } = commonEdges(before, after, { start: x, end: nextX }, { start: y, end: nextY })
    equal(x, x + head)
    x += head
    y += head
    const left = { start: x, end: nextX - tail }
    const right = { start: y, end: nextY - tail }
    emitMatches(left, right, (search && searchGap(before, after, left, right, budget)) || [])
    equal(left.end, nextX)
    x = nextX
    y = nextY
  }

  const left = { start: x, end: endX }
  const right = { start: y, end: endY }
  const shortest = preferShortest ? phraseMatches(before, after, left, right, budget) ??
    searchGap(before, after, left, right, budget) : null
  if (shortest) {
    emitMatches(left, right, shortest)
  } else {
    const stable = x < endX && y < endY ? anchors(before, after, left, right) : []
    for (const anchor of stable) {
      gap(anchor.x, anchor.y)
      equal(x, x + 1)
      x++
      y++
    }
    gap(endX, endY, !preferShortest || stable.length > 0)
  }
  equal(endX, before.length)
}

export function wordDiff(before, after) {
  for (const text of [before, after]) {
    if (typeof text !== 'string') throw new TypeError('document')
    if (text.length > maxBytes || encoder.encode(text).byteLength > maxBytes) throw new RangeError('capacity')
  }
  const result = []
  function append(type, text) {
    if (!text) return
    const last = result.at(-1)
    if (last?.type === type) last.text += text
    else result.push({ type, text })
  }
  if (before === after) {
    append('equal', before)
    return result
  }

  const beforeLines = lines(before)
  const afterLines = lines(after)
  const lineBudget = { remaining: comparisonBudget }
  const wordBudget = { remaining: comparisonBudget }
  align(beforeLines, afterLines, lineBudget,
    (start, end) => append('equal', beforeLines.slice(start, end).join('')),
    (leftStart, leftEnd, rightStart, rightEnd) => {
      const removed = beforeLines.slice(leftStart, leftEnd).join('')
      const added = afterLines.slice(rightStart, rightEnd).join('')
      if (!removed || !added) {
        append('remove', removed)
        append('add', added)
        return
      }
      const beforeWords = words(removed)
      const afterWords = words(added)
      align(beforeWords, afterWords, wordBudget,
        (start, end) => append('equal', beforeWords.slice(start, end).join('')),
        (startX, endX, startY, endY) => {
          append('remove', beforeWords.slice(startX, endX).join(''))
          append('add', afterWords.slice(startY, endY).join(''))
        }, true)
    })
  return result
}
