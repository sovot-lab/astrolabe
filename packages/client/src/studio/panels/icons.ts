const SVG_NS = 'http://www.w3.org/2000/svg';

export type IconName =
  | 'file-plus'
  | 'folder-open'
  | 'undo'
  | 'save'
  | 'download'
  | 'cpu'
  | 'database'
  | 'plus'
  | 'x'
  | 'chevron-down'
  | 'chevron-right'
  | 'alert-triangle'
  | 'check-circle'
  | 'search'
  | 'sliders'
  | 'castle'
  | 'mountain'
  | 'moon-star'
  | 'home'
  | 'box'
  | 'archway'
  | 'library'
  | 'blocks'
  | 'cursor'
  | 'move'
  | 'rotate'
  | 'scale'
  | 'footprints'
  | 'magnet'
  | 'panel-right'
  | 'layers'
  | 'focus'
  | 'scissors'
  | 'square-dot'
  | 'globe'
  | 'eye'
  | 'sun'
  | 'flame'
  | 'zap'
  | 'map'
  | 'compass'
  | 'list-tree'
  | 'file-code'
  | 'move-3d'
  | 'link'
  | 'shapes'
  | 'palette'
  | 'pin'
  | 'git-branch'
  | 'swords'
  | 'gem'
  | 'flag'
  | 'route'
  | 'scroll'
  | 'door-open'
  | 'user'
  | 'cloud-sun'
  | 'grid'
  | 'cube'
  | 'image'
  | 'copy'
  | 'trash'
  | 'info';

type SvgShape =
  | { t: 'path'; d: string }
  | { t: 'circle'; cx: number; cy: number; r: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; rx?: number }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number };

const ICON_SHAPES: Record<IconName, readonly SvgShape[]> = {
  'file-plus': [
    { t: 'path', d: 'M11.5 2.5H5.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V7Z' },
    { t: 'path', d: 'M11.5 2.5V7H16' },
    { t: 'line', x1: 10, y1: 10, x2: 10, y2: 14.5 },
    { t: 'line', x1: 7.75, y1: 12.25, x2: 12.25, y2: 12.25 },
  ],
  'folder-open': [
    { t: 'path', d: 'M3 5.5a1.5 1.5 0 0 1 1.5-1.5h3.5l1.5 2h6A1.5 1.5 0 0 1 17 7.5v1' },
    { t: 'path', d: 'M2.8 9.2h14.4l-1.4 6.1a1.4 1.4 0 0 1-1.35 1.05H5.55A1.4 1.4 0 0 1 4.2 15.3Z' },
  ],
  undo: [
    { t: 'path', d: 'M7 5.5 3.5 9 7 12.5' },
    { t: 'path', d: 'M4 9h8a4.5 4.5 0 1 1 0 9H9.5' },
  ],
  save: [
    { t: 'path', d: 'M4 3.5h9.5l3 3v9.5a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V5A1.5 1.5 0 0 1 4 3.5Z' },
    { t: 'path', d: 'M6 3.5v4.5h6V3.5' },
    { t: 'rect', x: 6, y: 12, w: 8, h: 5.5, rx: 0.5 },
  ],
  download: [
    { t: 'path', d: 'M10 3v9.5' },
    { t: 'path', d: 'm6.5 9.5 3.5 3.5 3.5-3.5' },
    { t: 'path', d: 'M3.5 14v2a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-2' },
  ],
  cpu: [
    { t: 'rect', x: 5.5, y: 5.5, w: 9, h: 9, rx: 1.5 },
    { t: 'rect', x: 8, y: 8, w: 4, h: 4, rx: 0.5 },
    { t: 'path', d: 'M8 2.5v3M12 2.5v3M8 14.5v3M12 14.5v3M2.5 8h3M2.5 12h3M14.5 8h3M14.5 12h3' },
  ],
  database: [
    { t: 'path', d: 'M4 5.5c0-1.4 2.7-2.5 6-2.5s6 1.1 6 2.5S13.3 8 10 8 4 6.9 4 5.5Z' },
    { t: 'path', d: 'M4 5.5v9c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-9' },
    { t: 'path', d: 'M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5' },
  ],
  plus: [
    { t: 'line', x1: 10, y1: 4, x2: 10, y2: 16 },
    { t: 'line', x1: 4, y1: 10, x2: 16, y2: 10 },
  ],
  x: [
    { t: 'line', x1: 5, y1: 5, x2: 15, y2: 15 },
    { t: 'line', x1: 15, y1: 5, x2: 5, y2: 15 },
  ],
  'chevron-down': [{ t: 'path', d: 'm5.5 7.5 4.5 5 4.5-5' }],
  'chevron-right': [{ t: 'path', d: 'm7.5 5.5 5 4.5-5 4.5' }],
  'alert-triangle': [
    { t: 'path', d: 'M10 3.2 2.6 16.2a1 1 0 0 0 .87 1.5h13.06a1 1 0 0 0 .87-1.5Z' },
    { t: 'line', x1: 10, y1: 8, x2: 10, y2: 12 },
    { t: 'circle', cx: 10, cy: 14.5, r: 0.6 },
  ],
  'check-circle': [
    { t: 'circle', cx: 10, cy: 10, r: 7.2 },
    { t: 'path', d: 'm6.8 10.2 2.1 2.1 4.4-4.6' },
  ],
  search: [
    { t: 'circle', cx: 8.8, cy: 8.8, r: 5.3 },
    { t: 'line', x1: 12.8, y1: 12.8, x2: 16.8, y2: 16.8 },
  ],
  sliders: [
    { t: 'path', d: 'M3.5 5.5h13M3.5 10h13M3.5 14.5h13' },
    { t: 'circle', cx: 7, cy: 5.5, r: 1.6 },
    { t: 'circle', cx: 13, cy: 10, r: 1.6 },
    { t: 'circle', cx: 8.5, cy: 14.5, r: 1.6 },
  ],
  castle: [
    { t: 'path', d: 'M4 17V7.5h2.5v2h2.2V6h2.6v3.5h2.2v-2H16V17Z' },
    { t: 'path', d: 'M8.5 17v-3.2a1.5 1.5 0 0 1 3 0V17' },
    { t: 'path', d: 'M4 7.5V5M6.5 7.5V5M13.5 7.5V5M16 7.5V5M8.7 6V3.8h2.6V6' },
  ],
  mountain: [
    { t: 'path', d: 'M2.5 16 8 6l3.5 5.5 2.5-3.5 3.5 8Z' },
    { t: 'path', d: 'm6.2 9.4 1.8 1.2 1.8-1.1' },
  ],
  'moon-star': [
    { t: 'path', d: 'M14.5 12.8A6.2 6.2 0 0 1 7.2 5.5a6.3 6.3 0 1 0 7.3 7.3Z' },
    { t: 'path', d: 'M14.5 3.5v3M13 5h3' },
  ],
  home: [
    { t: 'path', d: 'M3.5 9.5 10 3.8l6.5 5.7' },
    { t: 'path', d: 'M5.5 8.2v8.3h9V8.2' },
    { t: 'path', d: 'M8.8 16.5v-4.2h2.4v4.2' },
  ],
  box: [
    { t: 'path', d: 'm10 2.8 6.2 3.5v7.4L10 17.2l-6.2-3.5V6.3Z' },
    { t: 'path', d: 'M3.8 6.3 10 9.8l6.2-3.5M10 9.8v7.4' },
  ],
  archway: [
    { t: 'path', d: 'M3.5 17V4.5h13V17' },
    { t: 'path', d: 'M7 17v-5a3 3 0 0 1 6 0v5' },
    { t: 'path', d: 'M2.5 17h15' },
  ],
  library: [
    { t: 'rect', x: 3.5, y: 3.5, w: 3.2, h: 13, rx: 0.7 },
    { t: 'rect', x: 8.4, y: 3.5, w: 3.2, h: 13, rx: 0.7 },
    { t: 'path', d: 'm13.2 4.3 3.2-.6 1.8 12.6-3.2.6Z' },
  ],
  blocks: [
    { t: 'rect', x: 3, y: 10.5, w: 6.5, h: 6.5, rx: 1 },
    { t: 'rect', x: 10.5, y: 10.5, w: 6.5, h: 6.5, rx: 1 },
    { t: 'rect', x: 6.75, y: 3, w: 6.5, h: 6.5, rx: 1 },
  ],
  cursor: [
    { t: 'path', d: 'm4.5 3.5 10.5 5.4-4.7 1.4-2.1 4.6Z' },
    { t: 'line', x1: 11.2, y1: 11.2, x2: 15.5, y2: 15.5 },
  ],
  move: [
    { t: 'path', d: 'M10 2.8v14.4M2.8 10h14.4' },
    { t: 'path', d: 'm7.8 5 2.2-2.2L12.2 5M7.8 15l2.2 2.2L12.2 15M5 7.8 2.8 10 5 12.2M15 7.8 17.2 10 15 12.2' },
  ],
  rotate: [
    { t: 'path', d: 'M15.8 7.5A6.5 6.5 0 1 0 16.5 12' },
    { t: 'path', d: 'M16.5 3.8v3.9h-3.9' },
  ],
  scale: [
    { t: 'path', d: 'M12 3.5h4.5V8M8 16.5H3.5V12' },
    { t: 'path', d: 'M16.2 3.8 11.5 8.5M3.8 16.2l4.7-4.7' },
  ],
  footprints: [
    { t: 'path', d: 'M7 11.5c-1.4 0-2.3-1.2-2-2.8.3-1.6 1.2-3 2.3-3s1.8 1.2 1.6 2.8c-.2 1.6-.6 3-1.9 3Z' },
    { t: 'path', d: 'M6 13.8a1.4 1.4 0 1 0 2.6.5 1.4 1.4 0 0 0-2.6-.5Z' },
    { t: 'path', d: 'M13 13.5c-1.4 0-2.2-1.2-1.9-2.8.3-1.6 1.2-3 2.3-3s1.8 1.2 1.6 2.8c-.2 1.6-.7 3-2 3Z' },
    { t: 'path', d: 'M11.7 15.8a1.4 1.4 0 1 0 2.6.5 1.4 1.4 0 0 0-2.6-.5Z' },
  ],
  magnet: [
    { t: 'path', d: 'M5 4.5v5.8a5 5 0 0 0 10 0V4.5' },
    { t: 'path', d: 'M5 7.5h3M12 7.5h3M5 4.5h3v5.8a2 2 0 0 0 4 0V4.5h3' },
  ],
  'panel-right': [
    { t: 'rect', x: 3, y: 3.5, w: 14, h: 13, rx: 1.8 },
    { t: 'line', x1: 12.2, y1: 3.5, x2: 12.2, y2: 16.5 },
  ],
  layers: [
    { t: 'path', d: 'm10 3 7 3.8-7 3.8-7-3.8Z' },
    { t: 'path', d: 'm3 10.2 7 3.8 7-3.8M3 13.6l7 3.8 7-3.8' },
  ],
  focus: [
    { t: 'path', d: 'M3.5 7V4.5a1 1 0 0 1 1-1H7M13 3.5h2.5a1 1 0 0 1 1 1V7M16.5 13v2.5a1 1 0 0 1-1 1H13M7 16.5H4.5a1 1 0 0 1-1-1V13' },
    { t: 'circle', cx: 10, cy: 10, r: 2.3 },
  ],
  scissors: [
    { t: 'circle', cx: 5.5, cy: 6.2, r: 2.1 },
    { t: 'circle', cx: 5.5, cy: 13.8, r: 2.1 },
    { t: 'line', x1: 7.3, y1: 7.3, x2: 16.5, y2: 14.5 },
    { t: 'line', x1: 7.3, y1: 12.7, x2: 16.5, y2: 5.5 },
  ],
  'square-dot': [
    { t: 'rect', x: 3.5, y: 3.5, w: 13, h: 13, rx: 2 },
    { t: 'circle', cx: 10, cy: 10, r: 2.4 },
  ],
  globe: [
    { t: 'circle', cx: 10, cy: 10, r: 7.2 },
    { t: 'path', d: 'M2.8 10h14.4' },
    { t: 'path', d: 'M10 2.8c2 2.1 3 4.5 3 7.2s-1 5.1-3 7.2c-2-2.1-3-4.5-3-7.2s1-5.1 3-7.2Z' },
  ],
  eye: [
    { t: 'path', d: 'M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z' },
    { t: 'circle', cx: 10, cy: 10, r: 2.2 },
  ],
  sun: [
    { t: 'circle', cx: 10, cy: 10, r: 3.4 },
    { t: 'path', d: 'M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4' },
  ],
  flame: [
    { t: 'path', d: 'M10.4 2.8c.5 2.4-1.4 3.8-1.4 5.6 0 1 .8 1.8 1.8 1.8 1.2 0 1.9-1.1 1.7-2.4 2.1 1.4 3.2 3.4 3.2 5.4a5.7 5.7 0 1 1-11.4 0c0-3 2-5.4 6.1-10.4Z' },
  ],
  zap: [{ t: 'path', d: 'M11.2 2.5 4.8 11h5l-1 6.5 6.4-8.5h-5Z' }],
  map: [
    { t: 'path', d: 'M3 5.2 7.6 3.5l4.8 1.8L17 3.5v11.3l-4.6 1.7-4.8-1.8L3 16.5Z' },
    { t: 'line', x1: 7.6, y1: 3.5, x2: 7.6, y2: 14.7 },
    { t: 'line', x1: 12.4, y1: 5.3, x2: 12.4, y2: 16.5 },
  ],
  compass: [
    { t: 'circle', cx: 10, cy: 10, r: 7.2 },
    { t: 'path', d: 'm13.2 6.8-1.9 4.5-4.5 1.9 1.9-4.5Z' },
  ],
  'list-tree': [
    { t: 'path', d: 'M10 5h7M10 10h7M10 15h7' },
    { t: 'path', d: 'M4 4v11h3M4 10h3M4 5h3' },
  ],
  'file-code': [
    { t: 'path', d: 'M11.5 2.5h-6A1.5 1.5 0 0 0 4 4v12a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 16V7Z' },
    { t: 'path', d: 'M11.5 2.5V7H16' },
    { t: 'path', d: 'm8.2 10.5-1.7 1.8 1.7 1.7M11.8 10.5l1.7 1.8-1.7 1.7' },
  ],
  'move-3d': [
    { t: 'path', d: 'M5 15V4M5 15h11M5 15l4.2-4.2' },
    { t: 'path', d: 'm3.2 6 1.8-2 1.8 2M14 13.2l2 1.8-2 1.8M7.5 10.8h2v2' },
  ],
  link: [
    { t: 'path', d: 'M8.5 11.5a3.5 3.5 0 0 0 5 0l2.2-2.2a3.5 3.5 0 0 0-5-5l-1 1' },
    { t: 'path', d: 'M11.5 8.5a3.5 3.5 0 0 0-5 0L4.3 10.7a3.5 3.5 0 0 0 5 5l1-1' },
  ],
  shapes: [
    { t: 'path', d: 'M10 3 6.2 9.2h7.6Z' },
    { t: 'rect', x: 3.5, y: 11.5, w: 5.2, h: 5.2, rx: 0.8 },
    { t: 'circle', cx: 14.2, cy: 14.1, r: 2.6 },
  ],
  palette: [
    { t: 'path', d: 'M10 2.8a7.2 7.2 0 1 0 0 14.4 1.8 1.8 0 0 0 1.7-2.4c-.3-.7.2-1.4 1-1.4h1.5a3 3 0 0 0 3-3c0-4.2-3.2-7.6-7.2-7.6Z' },
    { t: 'circle', cx: 6.8, cy: 8.8, r: 0.8 },
    { t: 'circle', cx: 9.8, cy: 6.5, r: 0.8 },
    { t: 'circle', cx: 13.2, cy: 8.5, r: 0.8 },
  ],
  pin: [
    { t: 'path', d: 'M7 4h6l-1 4.5 2.2 2.2v1.3H5.8v-1.3L8 8.5Z' },
    { t: 'line', x1: 10, y1: 12, x2: 10, y2: 17 },
  ],
  'git-branch': [
    { t: 'circle', cx: 5.5, cy: 5.5, r: 1.8 },
    { t: 'circle', cx: 5.5, cy: 14.5, r: 1.8 },
    { t: 'circle', cx: 14.5, cy: 7.5, r: 1.8 },
    { t: 'path', d: 'M5.5 7.3v5.4M7.3 14.5c4.5 0 7.2-2.1 7.2-5.2' },
  ],
  swords: [
    { t: 'path', d: 'M14.5 3.5 16.5 3.5 16.5 5.5 7.8 14.2 5.8 12.2Z' },
    { t: 'path', d: 'm4 14 2 2M5 11.5l3.5 3.5M5.5 3.5 3.5 3.5 3.5 5.5l4.2 4.2M12.2 14.2 14.2 12.2l2.3 2.3M11.5 15 15 11.5' },
  ],
  gem: [
    { t: 'path', d: 'M5.5 4h9L17.2 8.2 10 16.5 2.8 8.2Z' },
    { t: 'path', d: 'M2.8 8.2h14.4M7.2 4l-1 4.2L10 16.5l3.8-8.3-1-4.2' },
  ],
  flag: [
    { t: 'line', x1: 4.8, y1: 3.5, x2: 4.8, y2: 17 },
    { t: 'path', d: 'M4.8 4.2h9.8l-2 3.2 2 3.3H4.8' },
  ],
  route: [
    { t: 'circle', cx: 5.2, cy: 14.8, r: 2 },
    { t: 'circle', cx: 14.8, cy: 5.2, r: 2 },
    { t: 'path', d: 'M7.2 14.8H11a2.2 2.2 0 0 0 0-4.4H9a2.2 2.2 0 0 1 0-4.4h3.8' },
  ],
  scroll: [
    { t: 'path', d: 'M6 4h9.5a1.8 1.8 0 0 1 1.8 1.8v1.4H15V15a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1.2h2.2' },
    { t: 'path', d: 'M6 4a2 2 0 0 0-2 2v7.8M7.8 8h4.8M7.8 11.2h4.8' },
  ],
  'door-open': [
    { t: 'path', d: 'M4 16.8h12M6 16.8V4.2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v12.6' },
    { t: 'path', d: 'M6 4.2 11.5 6v10.8' },
    { t: 'circle', cx: 9.8, cy: 10.5, r: 0.6 },
  ],
  user: [
    { t: 'circle', cx: 10, cy: 6.8, r: 3.1 },
    { t: 'path', d: 'M4 16.5a6 6 0 0 1 12 0' },
  ],
  'cloud-sun': [
    { t: 'path', d: 'M12.5 5.2a2.6 2.6 0 0 1 3.4 3.4' },
    { t: 'path', d: 'M13.5 2.5v1M17.2 6.5h1M16.1 3.8l.7-.7' },
    { t: 'path', d: 'M6.2 16.5h7.6a3 3 0 0 0 .3-6 4.2 4.2 0 0 0-8-1A3.4 3.4 0 0 0 6.2 16.5Z' },
  ],
  grid: [
    { t: 'rect', x: 3.5, y: 3.5, w: 13, h: 13, rx: 1.5 },
    { t: 'path', d: 'M7.8 3.5v13M12.2 3.5v13M3.5 7.8h13M3.5 12.2h13' },
  ],
  cube: [
    { t: 'path', d: 'm10 3 6 3.5v7L10 17l-6-3.5v-7Z' },
    { t: 'path', d: 'M4 6.5 10 10l6-3.5M10 10v7' },
  ],
  image: [
    { t: 'rect', x: 3.2, y: 4, w: 13.6, h: 12, rx: 1.8 },
    { t: 'circle', cx: 7.2, cy: 7.8, r: 1.1 },
    { t: 'path', d: 'm4.2 15.2 4-4.2 3 2.8 2.4-2.2 2.2 3.6' },
  ],
  copy: [
    { t: 'rect', x: 7.5, y: 7.5, w: 9, h: 9.5, rx: 1.5 },
    { t: 'path', d: 'M12.5 7.5V4.8A1.3 1.3 0 0 0 11.2 3.5H4.8A1.3 1.3 0 0 0 3.5 4.8v6.4a1.3 1.3 0 0 0 1.3 1.3h2.7' },
  ],
  trash: [
    { t: 'path', d: 'M3.8 5.5h12.4M8 5.5V3.8h4v1.7' },
    { t: 'path', d: 'M5.5 5.5l.8 10.2a1.3 1.3 0 0 0 1.3 1.2h4.8a1.3 1.3 0 0 0 1.3-1.2l.8-10.2' },
    { t: 'path', d: 'M8.5 8.8v5.2M11.5 8.8v5.2' },
  ],
  info: [
    { t: 'circle', cx: 10, cy: 10, r: 7.2 },
    { t: 'line', x1: 10, y1: 9.2, x2: 10, y2: 13.6 },
    { t: 'circle', cx: 10, cy: 6.4, r: 0.7 },
  ],
};

export const ALL_ICON_NAMES = Object.keys(ICON_SHAPES) as IconName[];

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/** Creates a 1.5px vector SVG icon node using SVG DOM elements. */
export function createIcon(name: IconName, size = 15, className?: string): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 20 20',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.55,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });
  svg.classList.add('ui-icon');
  if (className) {
    for (const c of className.split(/\s+/)) {
      if (c) svg.classList.add(c);
    }
  }
  for (const shape of ICON_SHAPES[name]) {
    if (shape.t === 'path') {
      svg.appendChild(svgEl('path', { d: shape.d }));
    } else if (shape.t === 'circle') {
      svg.appendChild(svgEl('circle', { cx: shape.cx, cy: shape.cy, r: shape.r }));
    } else if (shape.t === 'rect') {
      svg.appendChild(svgEl('rect', { x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: shape.rx ?? 0 }));
    } else {
      svg.appendChild(svgEl('line', { x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2 }));
    }
  }
  return svg;
}

/** Creates the bespoke Cartographer's Studio Astrolabe Surveyor A emblem. */
export function createAstrolabeLogo(size = 22): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    'aria-hidden': 'true',
  });
  svg.classList.add('tb-logo-svg');
  const g = svgEl('g', { transform: 'scale(0.09375)' });
  g.appendChild(svgEl('circle', { cx: 128, cy: 128, r: 126, fill: '#0b0d11' }));
  g.appendChild(svgEl('circle', { cx: 128, cy: 128, r: 116, fill: '#f3bc62' }));
  g.appendChild(svgEl('circle', { cx: 128, cy: 128, r: 92, fill: '#0b0d11' }));
  g.appendChild(svgEl('path', { d: 'M128 48 L190 176 H157 L128 96 L99 176 H66 Z', fill: '#eaedf3' }));
  g.appendChild(svgEl('path', { d: 'M56 156 Q126 139 174 121 Q136 166 56 156 Z', fill: '#f3bc62' }));
  g.appendChild(svgEl('path', { d: 'M180 70 L200 90 L180 110 L160 90 Z', fill: '#62d6ce' }));
  svg.appendChild(g);
  return svg;
}

/** Maps a hierarchy document node kind to its UI icon name. */
export function iconForNodeKind(kind: string): IconName {
  switch (kind) {
    case 'block':
    case 'room':
      return 'grid';
    case 'rmbBlock':
      return 'castle';
    case 'stage':
      return 'layers';
    case 'mesh':
    case 'poim':
      return 'cube';
    case 'prim':
      return 'shapes';
    case 'flat':
      return 'image';
    case 'light':
      return 'flame';
    case 'encounter':
      return 'swords';
    case 'loot':
      return 'gem';
    case 'npc':
      return 'user';
    case 'trigger':
      return 'zap';
    case 'pin':
      return 'pin';
    case 'doorSocket':
    case 'portal':
      return 'door-open';
    case 'spawn':
    case 'exit':
      return 'flag';
    case 'waypoint':
    case 'patrol':
      return 'route';
    case 'script':
    case 'scenario':
    case 'beat':
      return 'scroll';
    default:
      return 'box';
  }
}

/** Maps an authoring stage kind to its topbar/menu icon name. */
export function iconForStageKind(kind: string): IconName {
  switch (kind) {
    case 'classic_exterior':
      return 'castle';
    case 'outdoor_parcel':
      return 'mountain';
    case 'pocket_skybox':
      return 'moon-star';
    case 'classic_rmb_interior':
    case 'interior_shell':
      return 'home';
    case 'dungeon':
      return 'archway';
    default:
      return 'box';
  }
}

/** Builds a clean icon or icon+label button without HTML string parsing. */
export function createIconButton(
  icon: IconName,
  opts: {
    label?: string;
    title?: string;
    id?: string;
    className?: string;
    shortcut?: string;
    iconSize?: number;
  } = {},
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  if (opts.id) btn.id = opts.id;
  if (opts.className) btn.className = opts.className;
  if (opts.title) {
    btn.title = opts.shortcut ? `${opts.title} (${opts.shortcut})` : opts.title;
  } else if (opts.label && opts.shortcut) {
    btn.title = `${opts.label} (${opts.shortcut})`;
  }
  if (!opts.label && opts.title) {
    btn.setAttribute('aria-label', opts.title);
  }
  btn.appendChild(createIcon(icon, opts.iconSize ?? 15));
  if (opts.label) {
    const span = document.createElement('span');
    span.textContent = opts.label;
    btn.appendChild(span);
    if (opts.shortcut) {
      const kbd = document.createElement('kbd');
      kbd.className = 'ui-kbd';
      kbd.textContent = opts.shortcut;
      btn.appendChild(kbd);
    }
  }
  return btn;
}
