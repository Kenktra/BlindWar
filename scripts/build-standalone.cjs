const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const indexHtmlPath = path.join(rootDir, 'dist', 'client', 'index.html');
const html = fs.readFileSync(indexHtmlPath, 'utf8');

const cssMatch = html.match(/href="(\/assets\/[^"]+\.css)"/);
const jsMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
if (!cssMatch || !jsMatch) {
  throw new Error('Assets introuvables dans dist/client/index.html');
}

const css = fs.readFileSync(path.join(rootDir, 'dist', 'client', cssMatch[1]), 'utf8');
const rawJs = fs.readFileSync(path.join(rootDir, 'dist', 'client', jsMatch[1]), 'utf8');

if (css.includes('</style>') || /<\/script/i.test(rawJs)) {
  throw new Error('Balise </style> ou </script> non sécurisée dans le bundle');
}

// Replace dynamic Phaser chunk import (unreachable on file:// where Canvas2D runs) so zero external ./phaser-*.js request ever occurs
let standaloneJs = rawJs
  .replace(/import\(\s*["']\.\/phaser-[^"']+["']\s*\)/g, 'Promise.reject(new Error("standalone-canvas2d"))')
  .replace(/;?\s*export\s*\{[^}]*\}\s*;?\s*$/, '');

const usesImportMeta = /\bimport\.meta\b/.test(standaloneJs);
const scriptTag = usesImportMeta
  ? `<script type="module">\n${standaloneJs}\n    </script>`
  : `<script>\n(function(){\n${standaloneJs}\n})();\n    </script>`;

const out = html
  .replace(/^\s*<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>\r?\n?/gm, '')
  .replace(/\s*<script type="module" crossorigin src="\/assets\/[^"]+\.js"><\/script>\r?\n?/i, '\n')
  .replace(
    /<link rel="stylesheet" crossorigin href="\/assets\/[^"]+\.css">/i,
    () => '<style>\n' + css + '\n    </style>',
  )
  .replace(
    /<div id="root"><\/div>/i,
    () => '<div id="root"></div>\n    ' + scriptTag,
  );

if (out.includes('/assets/')) {
  throw new Error('Le fichier autonome contient encore une référence /assets/');
}
if (/import\(\s*["']\.\/phaser-/.test(out)) {
  throw new Error('Le fichier autonome contient encore un import dynamique ./phaser-*');
}

const outPath = path.join(rootDir, 'BLIND-WAR-JOUER.html');
fs.writeFileSync(outPath, out, 'utf8');

console.log(
  JSON.stringify({
    bytes: Buffer.byteLength(out, 'utf8'),
    scriptMode: usesImportMeta ? 'module' : 'classic-iife',
    hasExternalAssets: out.includes('/assets/'),
    hasDynamicPhaserImport: /import\(\s*["']\.\/phaser-/.test(out),
    hasTraqueur: out.includes('Traqueur'),
    hasExecuteur: out.includes('Exécuteur'),
    hasArbaletrier: out.includes('Arbalétrier'),
  }),
);
