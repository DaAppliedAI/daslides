/** What artwork may contain. Shared by the parser-based sanitizer (engine) and the browser one (editor). */
export const SVG_TAGS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'title', 'desc']);
export const SVG_ATTRIBUTES = new Set([
  'viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-opacity', 'fill-opacity', 'fill-rule', 'clip-rule', 'opacity', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1',
  'x2', 'y2', 'points', 'transform', 'id', 'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform', 'clip-path', 'mask', 'xmlns',
  'preserveaspectratio', 'fx', 'fy', 'vector-effect', 'aria-hidden', 'role',
]);
export const SVG_UNSAFE_VALUE = /javascript:|data:|url\(\s*['"]?(?!#)|expression\(|@import/i;
