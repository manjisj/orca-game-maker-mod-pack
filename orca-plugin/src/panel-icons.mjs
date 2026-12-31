// The icons of the panel, drawn here as 16 by 16 lines in the manner of Lucide. Each one is built element by element in the SVG namespace and takes the
// colour of the text around it. An icon only repeats what the text beside it says, so it is hidden from screen readers.
const SVG = 'http://www.w3.org/2000/svg'
const path = (d) => ['path', { d }], circle = (cx, cy, r) => ['circle', { cx, cy, r }], rect = (x, y, width, height, rx) => ['rect', { x, y, width, height, rx }]
const SHAPES = {
  folder: [path('M2 4.5a1 1 0 0 1 1-1h3l1.5 1.7H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z')],
  branch: [circle(4.5, 3.8, 1.6), circle(4.5, 12.2, 1.6), circle(11.5, 5.2, 1.6), path('M4.5 5.4v5.2M11.5 6.8c0 2.4-2.4 2.8-4.4 3.1-1.3.2-2.2.4-2.6 1')],
  chat: [path('M13.5 9.8a1.2 1.2 0 0 1-1.2 1.2H6l-3.5 2.6V3.7a1.2 1.2 0 0 1 1.2-1.2h8.6a1.2 1.2 0 0 1 1.2 1.2z')],
  terminal: [rect(1.8, 2.8, 12.4, 10.4, 1.4), path('M4.6 6l2.2 2-2.2 2M8.4 10.2h3')],
  sliders: [path('M2 4.5h6M11.6 4.5H14M2 11.5h2.4M8 11.5h6'), circle(9.8, 4.5, 1.8), circle(6.2, 11.5, 1.8)],
  layers: [path('M8 2l6 3-6 3-6-3zM2.4 8.2L8 11l5.6-2.8M2.4 11.2L8 14l5.6-2.8')],
  refresh: [path('M13.5 8a5.5 5.5 0 1 1-1.7-4M13.6 1.9v2.9h-2.9')],
  wizard: [path('M2.5 13.5l7.6-7.6M8.6 4.4l3 3M11.6 1.6v2.2M10.5 2.7h2.2M13.6 6.4v1.6M12.8 7.2h1.6M5.4 2.4V4M4.6 3.2h1.6')],
  download: [path('M8 2.2v7.4M4.9 6.7L8 9.8l3.1-3.1M2.5 12.2v.8a.8.8 0 0 0 .8.8h9.4a.8.8 0 0 0 .8-.8v-.8')],
  check: [path('M3 8.4l3.3 3.3L13 4.8')],
  alert: [path('M8 2.4l6 10.8H2zM8 6.6v2.9M8 11.3v.2')],
  sync: [path('M2.5 7a5.5 5.5 0 0 1 9.6-2.6L13.5 6M13.5 2.6V6h-3.4M13.5 9a5.5 5.5 0 0 1-9.6 2.6L2.5 10M2.5 13.4V10h3.4')],
  power: [path('M8 1.8v5.6M4.6 4a5.4 5.4 0 1 0 6.8 0')],
  chevron: [path('M6 3.8L10.2 8 6 12.2')]
}
export const ICON_NAMES = Object.keys(SHAPES)
/** One icon as an element of the given document. An unknown name is a mistake in the panel and throws. */
export function icon(name, doc = document) {
  const shapes = Object.hasOwn(SHAPES, name) ? SHAPES[name] : null
  if (!shapes) throw new Error('unknown icon ' + name)
  const make = (tag, attributes) => {
    const el = doc.createElementNS(SVG, tag)
    for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v))
    return el
  }
  const svg = make('svg', { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'icon icon-' + name })
  for (const [tag, attributes] of shapes) svg.append(make(tag, attributes))
  return svg
}
