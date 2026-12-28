// Small SVG charts. No library. Each mark can take keyboard focus, and its value shows on hover and on focus.
// Colours come from the theme tokens in analytics.css, so the charts read in light and dark.
import { axisLabels } from '../../../lib/analytics'

const PAD = { top: 18, right: 18, bottom: 40, left: 46 }
const WIDE = { name: 'chart-wide', WIDTH: 640, HEIGHT: 240, left: PAD.left }
const plainNumber = value => new Intl.NumberFormat('en-IN').format(value)

function niceMax(value) {
  if (!(value > 0)) return 4
  const step = 10 ** Math.floor(Math.log10(value))
  const nice = [1, 2, 2.5, 5, 10].map(factor => factor * step).find(candidate => candidate >= value)
  return Math.max(4, nice)
}

function ticks(max) {
  return [0, 1, 2, 3, 4].map(index => (max / 4) * index)
}

// Phones get a drawing made for their width, so nothing scrolls sideways and the text keeps its size.
// Only one of the two is ever displayed; the other is hidden from everyone.
function Frames({ fit, longest, draw }) {
  if (!fit) return <div className="chart-box">{draw({ ...WIDE, name: '' })}</div>
  return <div className="chart-box chart-fit">
    {draw({ ...WIDE, left: Math.max(WIDE.left, longest.length * 6.6 + 12) })}
    {draw({ name: 'chart-narrow', WIDTH: 340, HEIGHT: 220, left: Math.max(30, longest.length * 6.6 + 12), narrow: true })}
  </div>
}

// The same values as plain text, for anyone who would rather read than point at a chart.
export function ChartNumbers({ rows, empty }) {
  if (!rows.length) return null
  return <details className="table-more">
    <summary>Show as numbers</summary>
    <dl className="chart-numbers">{rows.map(row => <div key={row.key}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
    {empty && <p className="hint">{empty}</p>}
  </details>
}

function Empty({ title }) {
  return <div className="chart-empty" role="img" aria-label={`${title}: no data for this period`}>
    <p>No data for this period</p>
  </div>
}

// The value label above a point or bar. Its width is estimated from the text so it never leaves the chart.
function Tip({ x, y, text, WIDTH }) {
  const width = Math.max(44, text.length * 7 + 18)
  const left = Math.min(Math.max(x - width / 2, 2), WIDTH - width - 2)
  const top = Math.max(y - 36, 2)
  return <g className="chart-tip" aria-hidden="true">
    <rect x={left} y={top} width={width} height={26} rx={9} />
    <text x={left + width / 2} y={top + 17} textAnchor="middle">{text}</text>
  </g>
}

function Axes({ max, format, labels, xFor, yLabel, tidy, frame: { WIDTH, HEIGHT, left } }) {
  const inner = HEIGHT - PAD.top - PAD.bottom
  const every = Math.max(1, Math.ceil(labels.length / 8))
  return <g className="chart-axes" aria-hidden="true">
    {ticks(max).map(tick => {
      const y = PAD.top + inner - (tick / max) * inner
      return <g key={tick}>
        <line x1={left} x2={WIDTH - PAD.right} y1={y} y2={y} />
        <text x={left - 8} y={y + 4} textAnchor="end">{format(Math.round(tick * 10) / 10)}</text>
      </g>
    })}
    {tidy
      ? axisLabels(labels, labels.map((label, index) => xFor(index)), { width: WIDTH }).map(({ index, x, anchor }) =>
        <text key={index} x={x} y={HEIGHT - PAD.bottom + 18} textAnchor={anchor}>{labels[index]}</text>)
      : labels.map((label, index) => index % every === 0 &&
        <text key={index} x={xFor(index)} y={HEIGHT - PAD.bottom + 18} textAnchor="middle">{label}</text>)}
    {yLabel && <text className="chart-axis-name" x={left} y={HEIGHT - 6} textAnchor="start">{yLabel}</text>}
  </g>
}

export function LineChart({ title, points, format = plainNumber, yLabel, threshold, thresholdLabel, max: fixedMax, tidyLabels = false, fit }) {
  const values = points.map(point => point.value).filter(value => value != null)
  if (!values.length || values.every(value => Number(value) === 0)) return <Empty title={title} />
  const max = fixedMax ?? niceMax(Math.max(...values, threshold ?? 0))
  return <Frames fit={fit} longest={String(format(max))} draw={frame => {
  const { name, WIDTH, HEIGHT, left, narrow } = frame
  const inner = HEIGHT - PAD.top - PAD.bottom
  const span = WIDTH - left - PAD.right
  const xFor = index => left + (points.length === 1 ? span / 2 : (index / (points.length - 1)) * span)
  const yFor = value => PAD.top + inner - (Number(value) / max) * inner
  const drawn = points.map((point, index) => ({ ...point, x: xFor(index), y: point.value == null ? null : yFor(point.value) }))
  const path = drawn.filter(point => point.y != null).map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
  const base = PAD.top + inner
  const visible = drawn.filter(point => point.y != null)
  const area = visible.length > 1 ? `${path} L${visible.at(-1).x.toFixed(1)},${base} L${visible[0].x.toFixed(1)},${base} Z` : null
  return <svg key={name} className={`chart ${name}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={title}>
      <Axes max={max} format={format} labels={points.map(point => point.label)} xFor={xFor} yLabel={yLabel} tidy={tidyLabels || narrow} frame={frame} />
      {threshold != null && <g className="chart-threshold" aria-hidden="true">
        <line x1={left} x2={WIDTH - PAD.right} y1={yFor(threshold)} y2={yFor(threshold)} />
        <text x={WIDTH - PAD.right} y={yFor(threshold) - 6} textAnchor="end">{thresholdLabel}</text>
      </g>}
      {area && <path className="chart-area" d={area} />}
      <path className="chart-line" d={path} />
      {visible.map((point, index) => <g key={point.key ?? index} className="chart-point" tabIndex={0} role="img"
        aria-label={`${point.label}: ${format(point.value)}${point.note ? `, ${point.note}` : ''}`}>
        <circle className="chart-hit" cx={point.x} cy={point.y} r={14} />
        <circle className="chart-dot" cx={point.x} cy={point.y} r={visible.length > 40 ? 2.5 : 4} />
        <Tip x={point.x} y={point.y} text={`${point.short ?? point.label}: ${format(point.value)}`} WIDTH={WIDTH} />
      </g>)}
    </svg>
  }} />
}

export function BarChart({ title, bars, format = plainNumber, yLabel, fit }) {
  if (!bars.length || bars.every(bar => !Number(bar.value))) return <Empty title={title} />
  const max = niceMax(Math.max(...bars.map(bar => Number(bar.value))))
  return <Frames fit={fit} longest={String(format(max))} draw={frame => {
  const { name, WIDTH, HEIGHT, left, narrow } = frame
  const inner = HEIGHT - PAD.top - PAD.bottom
  const span = WIDTH - left - PAD.right
  const slot = span / bars.length
  const width = Math.min(44, slot * 0.62)
  const xFor = index => left + slot * index + slot / 2
  return <svg key={name} className={`chart ${name}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={title}>
      <Axes max={max} format={format} labels={bars.map(bar => bar.label)} xFor={xFor} yLabel={yLabel} tidy={narrow} frame={frame} />
      {bars.map((bar, index) => {
        const height = (Number(bar.value) / max) * inner
        const x = xFor(index)
        const y = PAD.top + inner - height
        return <g key={bar.key ?? index} className="chart-point" tabIndex={0} role="img" aria-label={`${bar.label}: ${format(bar.value)}`}>
          <rect className="chart-hit" x={x - slot / 2} y={PAD.top} width={slot} height={inner} />
          <rect className="chart-bar" x={x - width / 2} y={y} width={width} height={Math.max(height, Number(bar.value) ? 2 : 0)} rx={Math.min(6, width / 3)} />
          <Tip x={x} y={y} text={`${bar.short ?? bar.label}: ${format(bar.value)}`} WIDTH={WIDTH} />
        </g>
      })}
    </svg>
  }} />
}

// Horizontal steps for course progress and lesson drop-off. Each row shows its count and share of the first row.
// A long course keeps its later lessons one tap away.
export function StepBars({ title, steps, unit = 'learners', preview = 10 }) {
  if (!steps.length || !Number(steps[0].value) && steps.every(step => !Number(step.value))) return <Empty title={title} />
  const scale = { top: Math.max(...steps.map(step => Number(step.value)), 1), base: steps[0].label.toLowerCase() }
  scale.first = Number(steps[0].value) || scale.top
  if (steps.length <= preview + 2) return <Steps title={title} steps={steps} unit={unit} {...scale} />
  return <>
    <Steps title={title} steps={steps.slice(0, preview)} unit={unit} {...scale} />
    <details className="table-more">
      <summary>Show all {steps.length}</summary>
      <Steps title={`${title}, continued`} steps={steps.slice(preview)} from={preview} unit={unit} {...scale} />
    </details>
  </>
}

function Steps({ title, steps, unit, top, first, base, from = 0 }) {
  return <Frames fit longest="" draw={({ name, WIDTH, narrow }) => {
    // On a phone the label sits above its bar instead of beside it.
    const row = narrow ? 50 : 46
    const barStart = narrow ? 0 : 190
    const barTop = narrow ? 20 : 6
    const barHeight = narrow ? 16 : 24
    const barSpan = WIDTH - barStart - (narrow ? 90 : 120)
    const longest = narrow ? 44 : 26
    return <svg key={name} className={`chart chart-steps ${name}`} viewBox={`0 0 ${WIDTH} ${steps.length * row + 8}`} role="group" aria-label={title}>
      {steps.map((step, index) => {
        const value = Number(step.value)
        const share = Math.round((value / first) * 100)
        const y = index * row + 8
        const width = Math.max((value / top) * barSpan, value ? 3 : 0)
        const label = step.label.length > longest ? step.label.slice(0, longest - 1) + '…' : step.label
        return <g key={step.key ?? index} className="chart-point" tabIndex={0} role="img"
          aria-label={`${step.label}: ${plainNumber(value)} ${unit}, ${share}% of ${base}`}>
          <rect className="chart-hit" x={0} y={y - 4} width={WIDTH} height={row - 6} />
          <text className="chart-step-label" x={0} y={y + (narrow ? 12 : 22)}>{label}</text>
          <rect className="chart-track" x={barStart} y={y + barTop} width={barSpan} height={barHeight} rx={8} />
          <rect className="chart-bar" x={barStart} y={y + barTop} width={width} height={barHeight} rx={8} />
          <text className="chart-step-value" x={barStart + barSpan + 12} y={y + barTop + barHeight - (narrow ? 3 : 7)}>
            {plainNumber(value)}{from + index > 0 && <tspan className="chart-step-share"> · {share}%</tspan>}
          </text>
          <Tip x={barStart + Math.max(width, 40)} y={y + barTop} text={`${plainNumber(value)} ${unit} · ${share}%`} WIDTH={WIDTH} />
        </g>
      })}
    </svg>
  }} />
}
