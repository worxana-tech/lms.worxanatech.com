import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pointsLabel } from '../lib/quiz-card.js'
import { axisLabels } from '../lib/analytics.js'

test('quiz banner: "1 point" for exactly one, "points" otherwise, decimals as before', () => {
  assert.equal(pointsLabel(1), '1 point')
  assert.equal(pointsLabel('1'), '1 point')
  assert.equal(pointsLabel(1.0001), '1 point')
  assert.equal(pointsLabel(2), '2 points')
  assert.equal(pointsLabel(0), '0 points')
  assert.equal(pointsLabel(1.5), '1.5 points')
  assert.equal(pointsLabel(2.345), '2.35 points')
})

// The chart is 640 units wide; points span 46..622 as in the real chart.
const xs = count => Array.from({ length: count }, (_, i) => 46 + (count === 1 ? 288 : (i / (count - 1)) * 576))
const width = label => label.length * 6.6
const edges = ({ x, anchor }, label) => anchor === 'start' ? [x, x + width(label)] : anchor === 'end' ? [x - width(label), x] : [x - width(label) / 2, x + width(label) / 2]

test('chart labels: a repeated date is shown once', () => {
  const labels = Array(9).fill('16 Dec')
  const shown = axisLabels(labels, xs(9), { width: 640 })
  assert.equal(shown.length, 1)
  assert.equal(labels[shown[0].index], '16 Dec')
})

test('chart labels: never past the edges, never overlapping, and the last date is kept', () => {
  for (const count of [1, 2, 5, 12, 30, 60]) {
    const labels = Array.from({ length: count }, (_, i) => `${(i % 28) + 1} ${i < 28 ? 'Nov' : 'Dec'}`)
    const shown = axisLabels(labels, xs(count), { width: 640 })
    assert.equal(shown.at(-1).index, count - 1, `last label kept for ${count} points`)
    let right = -Infinity
    for (const item of shown) {
      const [left, end] = edges(item, labels[item.index])
      assert.ok(left >= 0 && end <= 640, `label ${labels[item.index]} stays inside the chart (${count} points)`)
      assert.ok(left >= right, `labels do not overlap (${count} points)`)
      right = end
    }
  }
})

test('chart labels: the first and last labels are anchored inward at the edges', () => {
  const shown = axisLabels(['1 Dec', '18 Dec'], [46, 622], { width: 640 })
  assert.deepEqual(shown.map(item => item.anchor), ['middle', 'end'])
})
