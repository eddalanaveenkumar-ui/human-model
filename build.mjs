import { build, context } from 'esbuild';
// *.worker.js files are bundled on their own and shipped inside app.js as text, so they also run from file://
export const workers = { name: 'workers', setup(b) { b.onLoad({ filter: /\.worker\.js$/ }, async a => { const r = await build({ entryPoints: [a.path], bundle: true, format: 'iife', minify: true, write: false, target: 'es2022' }); return { contents: r.outputFiles[0].text, loader: 'text' }; }); } };
const o = { entryPoints: ['src/main.js'], bundle: true, format: 'iife', outfile: 'app.js', minify: true, target: 'es2022', loader: { '.css': 'text' }, logLevel: 'info', legalComments: 'none', plugins: [workers] };
if (process.argv[1]?.endsWith('build.mjs')) { if (process.argv.includes('--watch')) { const c = await context(o); await c.watch(); await c.serve({ servedir: '.', port: 5173 }); console.log('http://localhost:5173'); } else await build(o); }
