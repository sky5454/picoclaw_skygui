#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { parseArgs, TextDecoder } = require('node:util');
const { compileReviewColors } = require('./compile-review-colors.cjs');

const defaultPackage = '@arco-design/web-vue';
const usage = 'Usage: node webgui/themes/apply-arco-theme.cjs --input <html> --output <html> [--package <name>] [--package-root <directory>]';
const marker = '<style id="arco-theme">';
const assetTypes = new Map(Object.entries({
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.ttc': 'font/collection', '.eot': 'application/vnd.ms-fontobject',
}));

function readUtf8(filename) {
  const bytes = fs.readFileSync(filename);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`File is not valid UTF-8: ${filename}`);
  }
}

function findStylesheet(packageName, packageRoot) {
  const namePart = '[a-z0-9][a-z0-9._-]*';
  if (!new RegExp(`^(?:@${namePart}/)?${namePart}$`).test(packageName)) {
    throw new Error(`Invalid npm package name: ${packageName}`);
  }

  if (!fs.statSync(packageRoot, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Package root does not exist or is not a directory: ${packageRoot}`);
  }

  const entry = packageName === defaultPackage ? 'dist/arco.css' : 'css/arco.css';
  let directory = packageRoot;
  while (true) {
    const modules = path.basename(directory) === 'node_modules' ? directory : path.join(directory, 'node_modules');
    const packageDirectory = path.join(modules, packageName);
    if (fs.statSync(packageDirectory, { throwIfNoEntry: false })?.isDirectory()) {
      const filename = path.join(packageDirectory, entry);
      if (!fs.statSync(filename, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`Missing precompiled stylesheet ${entry} in installed package ${packageName}: ${filename}`);
      }
      return { filename, packageDirectory };
    }
    const parent = path.dirname(directory);
    if (parent === directory) throw new Error(`Package ${packageName} is not installed under ${packageRoot} or its ancestors`);
    directory = parent;
  }
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function readStylesheet({ filename, packageDirectory }) {
  const packageRealPath = fs.realpathSync(packageDirectory);
  if (!isWithin(packageRealPath, fs.realpathSync(filename))) {
    throw new Error(`Stylesheet symlink leaves the installed theme package: ${filename}`);
  }

  let cssTree;
  try {
    cssTree = require('css-tree');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new Error('CSS parser is missing. Run npm ci --prefix webgui/themes before applying a theme.');
  }

  const css = readUtf8(filename).replace(/^\ufeff/, '');
  if (!css.trim()) throw new Error(`Stylesheet is empty: ${filename}`);
  if (/<\/style/i.test(css)) throw new Error(`Stylesheet contains an unsafe </style sequence: ${filename}`);

  const ast = cssTree.parse(css, {
    filename,
    positions: true,
    parseCustomProperty: true,
    onParseError(error) { throw new Error(`Cannot parse CSS in ${filename}: ${error.message}`); },
  });

  const encodedAssets = new Map();
  const replacements = [];

  function embedUrl(node, encode) {
    const url = node.value.trim();
    if (/^(?:data:|#)/i.test(url)) return;

    const location = `${filename}:${node.loc.start.line}:${node.loc.start.column}`;
    const fail = reason => { throw new Error(`${location}: ${reason}: ${JSON.stringify(url)}`); };
    if (!url || /^(?:[a-z][a-z0-9+.-]*:|[/\\])/i.test(url)) {
      fail('Expected a package-relative asset URL, data URL, or local fragment');
    }

    // A query affects a server request, not the bytes of a packaged file. Keep the SVG fragment.
    const encodedPath = url.split(/[?#]/, 1)[0];
    let relativePath;
    try {
      relativePath = decodeURIComponent(encodedPath);
    } catch {
      fail('Invalid percent encoding in asset path');
    }
    if (!relativePath || /^(?:[a-z][a-z0-9+.-]*:|[/\\])/i.test(relativePath) || relativePath.includes('\0')) {
      fail('Expected a package-relative asset path');
    }

    const assetPath = path.resolve(path.dirname(filename), relativePath.replaceAll('\\', '/'));
    if (!isWithin(packageDirectory, assetPath)) fail('Asset path leaves the installed theme package');
    if (!fs.statSync(assetPath, { throwIfNoEntry: false })?.isFile()) fail('Asset file is missing or is not a regular file');
    const realPath = fs.realpathSync(assetPath);
    if (!isWithin(packageRealPath, realPath)) fail('Asset symlink leaves the installed theme package');

    const mime = assetTypes.get(path.extname(assetPath).toLowerCase());
    if (!mime) fail('Unsupported asset type; use a packaged image or font');
    if (!encodedAssets.has(realPath)) encodedAssets.set(realPath, fs.readFileSync(realPath).toString('base64'));
    const fragment = new URL(url, 'https://asset.invalid/').hash;
    const value = encode(`data:${mime};base64,${encodedAssets.get(realPath)}${fragment}`);
    replacements.push({ start: node.loc.start.offset, end: node.loc.end.offset, value });
  }

  cssTree.walk(ast, node => {
    if (node.type === 'Atrule' && cssTree.ident.decode(node.name).toLowerCase() === 'import') {
      throw new Error(`${filename}:${node.loc.start.line}: @import is not supported. Publish a precompiled theme with imports already bundled.`);
    }
    if (node.type === 'Url') embedUrl(node, cssTree.url.encode);
    if (node.type !== 'Function') return;
    const name = cssTree.ident.decode(node.name).toLowerCase();
    if (['url', 'src', 'image', 'image-set', '-webkit-image-set'].includes(name)) {
      node.children.forEach(child => {
        if (child.type === 'String') embedUrl(child, cssTree.string.encode);
      });
    }
  });

  // Preserve CSS source and comments outside the URLs we actually replace.
  const parts = [];
  let cursor = 0;
  for (const { start, end, value } of replacements.sort((a, b) => a.start - b.start)) {
    parts.push(css.slice(cursor, start), value);
    cursor = end;
  }
  return parts.length ? parts.concat(css.slice(cursor)).join('') : css;
}

function replaceTheme(html, css) {
  // The review build emits one canonical marker; skip literals inside raw text and comments.
  const tags = /<(?:!--[\s\S]*?(?:-->|$)|\/?([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>)/gi;
  const rawText = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
  const ranges = [];
  let templateDepth = 0;
  for (let tag; (tag = tags.exec(html));) {
    if (!tag[1]) continue;
    const name = tag[1].toLowerCase();
    const closing = tag[0].startsWith('</');
    if (name === 'template') templateDepth = Math.max(0, templateDepth + (closing ? -1 : 1));
    if (closing || !rawText.has(name)) continue;

    const endTag = new RegExp(`</${name}\\s*>`, 'gi');
    endTag.lastIndex = tags.lastIndex;
    const end = endTag.exec(html);
    if (tag[0] === marker && templateDepth === 0) {
      if (!end) throw new Error('Input has an unclosed arco-theme style element');
      ranges.push([tags.lastIndex, end.index]);
    }
    tags.lastIndex = end ? endTag.lastIndex : html.length;
  }
  if (ranges.length !== 1) throw new Error(`Expected one ${marker} element in input HTML, found ${ranges.length}`);
  const [[start, end]] = ranges;
  const lineEnding = /^(?:\r\n|\r|\n)/.exec(html.slice(start))?.[0] || '\n';
  const theme = css.trim().replace(/\r\n?|\n/g, lineEnding);
  return `${html.slice(0, start)}${lineEnding}${theme}${lineEnding}${html.slice(end)}`;
}

function main() {
  const { values } = parseArgs({ options: {
    input: { type: 'string' },
    output: { type: 'string' },
    package: { type: 'string', default: defaultPackage },
    'package-root': { type: 'string', default: __dirname },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return console.log(usage);
  if (!values.input || !values.output) throw new Error(usage);

  const stylesheet = findStylesheet(values.package, path.resolve(values['package-root']));
  const css = readStylesheet(stylesheet);
  const output = path.resolve(values.output);
  const html = compileReviewColors(replaceTheme(readUtf8(values.input), css));
  const temporary = path.join(path.dirname(output), `.arco-theme-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, html, { flag: 'wx' });
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  console.log(`Applied ${values.package} from ${stylesheet.filename} to ${output}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`apply-arco-theme: ${error.message}`);
    process.exitCode = 1;
  }
}
module.exports = { readStylesheet };
