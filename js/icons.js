// The icons of the app: one family, lines of 2 px, in the colour of the text around them.

const P = (d) => ['path', { d }];
const ICONS = {
  left: [P('M15 5l-7 7 7 7')],
  right: [P('M9 5l7 7-7 7')],
  pen: [P('M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z')],
  lock: [['rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }], P('M8 11V8a4 4 0 0 1 8 0v3')],
  check: [P('M5 12.5l4.5 4.5L19 7.5')],
  cross: [P('M6 6l12 12M18 6L6 18')],
  eraser: [P('M20 20H9l-5-5a2 2 0 0 1 0-3l8-8a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-7 7'), P('M8 9l7 7')],
  plus: [P('M12 5v14M5 12h14')],
  minus: [P('M5 12h14')],
  search: [['circle', { cx: 11, cy: 11, r: 6.5 }], P('M16 16l4.5 4.5')],
  lamp: [P('M13 3L6 13h5l-1 8 7-10h-5z')],
  camoff: [P('M4 8h3l2-3h6l2 3h3v11H4z'), P('M3 3l18 18')],
  pause: [P('M9 6v12M15 6v12')],
  offline: [P('M5 12.5a10 10 0 0 1 4-2.4M15 10.1a10 10 0 0 1 4 2.4M8.5 16a5 5 0 0 1 7 0'), P('M12 19.5h.01M4 4l16 16')],
  wait: [['circle', { cx: 12, cy: 12, r: 8 }], P('M12 7.5V12l3 2')],
  alert: [['circle', { cx: 12, cy: 12, r: 8.5 }], P('M12 8v4.5M12 15.8h.01')],
  pin: [P('M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z'), ['circle', { cx: 12, cy: 10, r: 2.2 }]],
  // left out of the count; 'nought' is the number 0
  zero: [['circle', { cx: 12, cy: 12, r: 8 }], P('M6.5 17.5l11-11')],
  nought: [['rect', { x: 7, y: 4, width: 10, height: 16, rx: 5 }]],
  user: [['circle', { cx: 12, cy: 8, r: 4 }], P('M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5')],
  dots: [['path', { d: 'M5 12h.01M12 12h.01M19 12h.01', 'stroke-width': 3.2 }]],
};

const NS = 'http://www.w3.org/2000/svg';
function make(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export function icon(name, size = 20) {
  const svg = make('svg', {
    'aria-hidden': 'true', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'icon',
  });
  for (const [tag, attrs] of ICONS[name]) svg.append(make(tag, attrs));
  return svg;
}
