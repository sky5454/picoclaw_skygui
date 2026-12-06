// Design Lab packages provide RGB channel tuples. Resolve them at import so the
// review page uses complete OKLCH colors, including for component states.
const css = require('css-tree');
const { converter, parse: parseColor } = require('culori');
const { parse: parseHtml } = require('parse5');

const toOklch = converter('oklch');
const cache = new Map();
const round = value => Number(value.toFixed(7));
const colorFunctions = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|color)$/i;
const tuples = /^(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)$/;
const palette = /^--(?:red|orangered|orange|gold|yellow|lime|green|cyan|blue|arcoblue|purple|pinkpurple|magenta|gray|primary|success|danger|warning|link)-\d+$/;
const paintAttributes = new Set(['color', 'fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color']);

function literal(value) {
  if (cache.has(value)) return cache.get(value);
  const parsed = parseColor(value);
  if (!parsed) return undefined;
  const { l, c, h, alpha = 1 } = toOklch(parsed);
  const neutral = c < 0.0000005;
  const hue = neutral || h === undefined ? 'none' : round(h);
  const opacity = alpha < 1 ? ' / ' + round(alpha) : '';
  const result = 'oklch(' + round(l) + ' ' + (neutral ? 0 : round(c)) + ' ' + hue + opacity + ')';
  cache.set(value, result);
  return result;
}

function patch(source, changes) {
  if (!changes.length) return source;
  changes.sort((a, b) => a.start - b.start);
  const parts = [];
  let cursor = 0;
  for (const { start, end, text } of changes) {
    parts.push(source.slice(cursor, start), text);
    cursor = end;
  }
  return parts.join('') + source.slice(cursor);
}

function svgAsset(url) {
  const prefix = /^data:image\/svg\+xml(?:;[^,]*)?,/i.exec(url)?.[0];
  if (!prefix) return url;
  const hash = url.indexOf('#', prefix.length);
  const payload = url.slice(prefix.length, hash < 0 ? undefined : hash);
  const fragment = hash < 0 ? '' : url.slice(hash);
  const encoded = /;base64,/i.test(prefix);
  const svg = encoded ? Buffer.from(payload, 'base64').toString('utf8') : decodeURIComponent(payload);
  const compiled = compileReviewColors(svg);
  if (svg === compiled) return url;
  const data = encoded ? Buffer.from(compiled).toString('base64') : encodeURIComponent(compiled);
  return prefix + data + fragment;
}

function readChannelTokens(trees) {
  const tokens = new Set();
  const aliases = new Map();
  for (const tree of trees) {
    css.walk(tree, node => {
      if (node.type === 'Function' && /^rgba?$/i.test(node.name)) {
        const first = node.children.first;
        if (first?.type === 'Function' && first.name === 'var') tokens.add(first.children.first.name);
      }
      if (node.type === 'Declaration' && node.property.startsWith('--')) {
        const value = node.value.children?.first;
        if (value?.type === 'Function' && value.name === 'var') {
          if (!aliases.has(node.property)) aliases.set(node.property, new Set());
          aliases.get(node.property).add(value.children.first.name);
        }
      }
    });
  }
  // Set iteration includes items added while visiting earlier aliases.
  for (const name of tokens) for (const target of aliases.get(name) || []) tokens.add(target);
  return tokens;
}

function channelReference(node) {
  const args = node.children.toArray();
  if (args[0]?.type !== 'Function' || args[0].name !== 'var') return undefined;
  const ref = css.generate(args[0]);
  if (args.length === 1) return ref;
  if (args.length !== 3 || ![',', '/'].includes(args[1].value)) return undefined;
  return 'oklch(from ' + ref + ' l c h / ' + css.generate(args[2]) + ')';
}

function normalizeCss(source, tree, channels) {
  const changes = [];
  function replace(node, text) {
    changes.push({ start: node.loc.start.offset, end: node.loc.end.offset, text });
  }
  css.walk(tree, { visit: 'Declaration', enter(declaration) {
    const { property, value } = declaration;
    const text = source.slice(value.loc.start.offset, value.loc.end.offset);
    if (channels.has(property) || palette.test(property)) {
      const tuple = tuples.exec(text.trim());
      if (tuple) {
        replace(value, literal('rgb(' + tuple[1] + ',' + tuple[2] + ',' + tuple[3] + ')'));
        return;
      }
    }
    const isPaint = property.startsWith('--') || /color|background|border|outline|shadow|fill|stroke|decoration|column-rule|filter|caret/i.test(property);
    css.walk(value, { enter(node) {
      if (node.type === 'Url' || node.type === 'String') {
        const image = node.type === 'Url' || /^(?:image|src|(?:-webkit-)?image-set)$/i.test(this.function?.name || '');
        const url = image ? svgAsset(node.value) : node.value;
        if (url !== node.value) replace(node, node.type === 'Url' ? css.url.encode(url) : css.string.encode(url));
        return this.skip;
      }
      if (node.type === 'Hash') {
        const color = literal('#' + node.value);
        if (color) replace(node, color);
      }
      if (node.type === 'Identifier' && isPaint && /^[a-z]+$/i.test(node.name) && !/^(?:transparent|currentcolor)$/i.test(node.name)) {
        const color = literal(node.name);
        if (color) replace(node, color);
      }
      if (node.type !== 'Function') return;
      const fn = node.name.toLowerCase();
      if (colorFunctions.test(fn)) {
        const raw = source.slice(node.loc.start.offset, node.loc.end.offset);
        const color = /^rgba?$/.test(fn) ? channelReference(node) || literal(raw) : literal(raw);
        if (!color) throw new Error('Unsupported color expression in ' + property + ': ' + raw);
        replace(node, color);
        return this.skip;
      }
      if (fn === 'color-mix' || fn.endsWith('-gradient')) {
        const args = node.children.toArray();
        const comma = args.findIndex(part => part.type === 'Operator' && part.value === ',');
        const head = comma < 0 ? args : args.slice(0, comma);
        const space = head.findIndex(part => part.type === 'Identifier' && part.name === 'in');
        if (space >= 0 && head[space + 1]?.name !== 'oklch') replace(head[space + 1], 'oklch');
        if (fn.endsWith('-gradient') && space < 0 && comma >= 0) {
          const first = head[0];
          const geometry = first?.type === 'Dimension' || /^(?:to|from|at|circle|ellipse|closest-side|closest-corner|farthest-side|farthest-corner)$/.test(first?.name);
          const start = geometry ? args[comma].loc.start.offset : source.indexOf('(', node.loc.start.offset) + 1;
          changes.push({ start, end: start, text: geometry ? ' in oklch' : 'in oklch, ' });
        }
      }
    } });
  } });
  return patch(source, changes);
}

function compileReviewColors(html) {
  const sheets = [];
  const changes = [];
  const ast = parseHtml(html, { sourceCodeLocationInfo: true });
  function attribute(node, attr, value) {
    if (value === attr.value) return;
    const loc = node.sourceCodeLocation.attrs[attr.name];
    const escaped = value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    changes.push({ start: loc.startOffset, end: loc.endOffset, text: attr.name + '="' + escaped + '"' });
  }
  function sheet(text, context, write) {
    sheets.push({ text, tree: css.parse(text, { context, positions: true, parseCustomProperty: true }), write });
  }
  function visit(node) {
    const loc = node.sourceCodeLocation;
    if (node.tagName === 'style' && loc?.endTag) {
      const start = loc.startTag.endOffset, end = loc.endTag.startOffset;
      sheet(html.slice(start, end), 'stylesheet', text => changes.push({ start, end, text }));
    }
    for (const attr of node.attrs || []) {
      if (!loc?.attrs?.[attr.name]) continue;
      if (attr.name === 'style') sheet(attr.value, 'declarationList', text => attribute(node, attr, text));
      else if (paintAttributes.has(attr.name) && !/^(?:currentcolor|transparent|none)$/i.test(attr.value)) {
        const color = literal(attr.value);
        if (color) attribute(node, attr, color);
      } else if (attr.name === 'srcdoc' || attr.name === 'data-srcdoc') {
        attribute(node, attr, compileReviewColors(attr.value));
      } else if (attr.name === 'src' || attr.name === 'href') {
        attribute(node, attr, svgAsset(attr.value));
      }
    }
    for (const child of node.childNodes || []) visit(child);
    if (node.content) visit(node.content);
  }
  visit(ast);
  const channels = readChannelTokens(sheets.map(sheet => sheet.tree));
  for (const { text, tree, write } of sheets) {
    const result = normalizeCss(text, tree, channels);
    if (result !== text) write(result);
  }
  return patch(html, changes);
}
function compileStylesheet(source) {
  const tree = css.parse(source, { positions: true, parseCustomProperty: true });
  return normalizeCss(source, tree, readChannelTokens([tree]));
}

module.exports = { compileReviewColors, compileStylesheet };
