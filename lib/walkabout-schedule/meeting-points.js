import { normText } from './normalise.js'

const STOP_WORDS = new Set([
  'the', 'to', 'of', 'at', 'and', 'a', 'an', 'entrance', 'outside', 'front', 'car', 'park',
  'block', 'road', 'meeting', 'point', 'near', 'opposite', 'opp',
])

function distinctiveTokens(value) {
  return [...new Set(normText(value).split(' ').filter((token) => token && !STOP_WORDS.has(token) && !/^\d+$/.test(token)))]
}

function levenshteinRatio(left, right) {
  if (left === right) return 1
  const aLen = left.length
  const bLen = right.length
  if (!aLen || !bLen) return 0
  const rows = Array.from({ length: aLen + 1 }, () => new Array(bLen + 1).fill(0))
  for (let i = 0; i <= aLen; i += 1) rows[i][0] = i
  for (let j = 0; j <= bLen; j += 1) rows[0][j] = j
  for (let i = 1; i <= aLen; i += 1) {
    for (let j = 1; j <= bLen; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost)
    }
  }
  return 1 - rows[aLen][bLen] / Math.max(aLen, bLen)
}

export function similarMeetingPoint(left, right) {
  const a = normText(left)
  const b = normText(right)
  if (!a || !b) return false
  if (a === b) return true
  const leftTokens = distinctiveTokens(left)
  const rightTokens = distinctiveTokens(right)
  if (!leftTokens.length || !rightTokens.length) return false
  let matched = 0
  for (const token of leftTokens) {
    if (rightTokens.some((other) => token === other || levenshteinRatio(token, other) >= 0.84)) matched += 1
  }
  return matched / leftTokens.length >= 0.6 && matched / rightTokens.length >= 0.6
}

export function clusterMeetingPoints(values) {
  const unique = []
  for (const value of values) {
    const text = String(value ?? '').trim()
    if (!text) continue
    if (!unique.some((item) => normText(item) === normText(text))) unique.push(text)
  }
  unique.sort((a, b) => normText(a).localeCompare(normText(b)) || a.localeCompare(b))
  const clusters = []
  for (const value of unique) {
    const cluster = clusters.find((group) => group.some((item) => similarMeetingPoint(item, value)))
    if (cluster) cluster.push(value)
    else clusters.push([value])
  }
  return clusters
}
