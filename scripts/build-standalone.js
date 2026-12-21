'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css', 'app.css'), 'utf8');

const jsFiles = [
  'js/nsips-parser.js',
  'js/clinical-rules.js',
  'js/jahis-export.js',
  'js/demo-data.js',
  'js/ipad-input.js',
  'js/app.js',
];

const bundledJs = jsFiles
  .map((rel) => {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/<\/script>/gi, '<\\/script>');
    return `/* === ${rel} === */\n${code}`;
  })
  .join('\n\n');

let standalone = html.replace(
  '<link rel="stylesheet" href="css/app.css">',
  () => `<style>\n${css}\n</style>`
);
if (standalone === html) {
  throw new Error('Failed to inline css/app.css into standalone HTML');
}

const beforeJs = standalone;
standalone = standalone.replace(
  /\s*<script src="js\/nsips-parser\.js"><\/script>\s*<script src="js\/clinical-rules\.js"><\/script>\s*<script src="js\/jahis-export\.js"><\/script>\s*<script src="js\/demo-data\.js"><\/script>\s*<script src="js\/ipad-input\.js"><\/script>\s*<script src="js\/app\.js"><\/script>/,
  () => `\n  <script>\n${bundledJs}\n  </script>`
);
if (standalone === beforeJs) {
  throw new Error('Failed to inline JS bundle into standalone HTML');
}

const outPath = path.join(ROOT, 'lily-ipad-connect.html');
fs.writeFileSync(outPath, standalone, 'utf8');
console.log(`Generated ${outPath} (${Buffer.byteLength(standalone, 'utf8')} bytes)`);
