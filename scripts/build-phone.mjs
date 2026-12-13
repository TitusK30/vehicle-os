// Builds phone/vehicle-os.html: the whole app in one self-contained page that
// needs no server (hosted as a Claude artifact). Reuses the server's helper
// code and the web app's UI so the two editions can't drift apart.
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
// Turn the server's ES modules into plain script: drop imports, drop `export`.
const plain = src => src.replace(/^import .*$/gm, '').replace(/^export (async )?(function|const|class)/gm, '$1$2').replace(/^export \{[^}]*\};?$/gm, '');

const local = [plain(read('server/ai/categorize.js')), plain(read('server/maintenance.js')), plain(read('server/insights.js')), plain(read('server/ai/stub.js')), read('phone/localapi.js')].join('\n');
const html = read('phone/template.html')
  .replace('/*CSS*/', () => read('public/app.css'))
  .replace('/*LOCALAPI*/', () => local.replaceAll('</script', '<\\/script'))
  .replace('/*APP*/', () => read('public/app.js').replaceAll('</script', '<\\/script'));
fs.writeFileSync(new URL('../phone/vehicle-os.html', import.meta.url), html);
console.log('phone/vehicle-os.html', (html.length / 1024).toFixed(0) + ' KB');
