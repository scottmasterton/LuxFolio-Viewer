// Tests of the finished viewer, in a real browser. Needs Node 22 or newer and Chrome or Edge, and nothing else.
//
//     node tests/run.mjs                   test dist/LuxFolio Viewer.html
//     node tests/run.mjs --file other.html test another build
//     node tests/run.mjs windows share     only these tests
//
// Every test has its own temporary browser profile, so your own LuxFolio is never touched. They run side by side.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2);
const at = args.indexOf('--file'), VIEWER = at < 0 ? path.join(ROOT, 'dist', 'LuxFolio Viewer.html') : path.resolve(args.splice(at, 2)[1]);
const BROWSER = [process.env.LUX_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
function check(ok, what) { if (!ok) throw new Error(what); }
async function until(fn, what, ms = 15000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited too long: ' + what); await sleep(100); } }

function makePdf(file, pages, pad = 0) {
  const parts = [], off = []; let len = 0; const add = b => { b = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(b); len += b.length; };
  const obj = (i, b) => { off[i] = len; add(i + ' 0 obj\n'); add(b); add('\nendobj\n'); };
  add('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, `<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => 4 + 2 * i + ' 0 R').join(' ')}]>>`); obj(3, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>');
  for (let i = 0; i < pages; i++) { const s = `BT /F1 40 Tf 60 700 Td (Page ${i + 1}) Tj ET`; obj(4 + 2 * i, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + 2 * i} 0 R>>`); obj(5 + 2 * i, `<</Length ${s.length}>>stream\n${s}\nendstream`); }
  let n = 4 + 2 * pages; if (pad) { off[n] = len; add(`${n} 0 obj\n<</Length ${pad}>>stream\n`); add(Buffer.alloc(pad, 65)); add('\nendstream\nendobj\n'); n++; }
  const x = len; add(`xref\n0 ${n}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer<</Size ${n}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  fs.writeFileSync(file, Buffer.concat(parts));
}

// A browser with a profile of its own, and a folder and small web server for the test
async function start(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luxtest-' + name + '-')), site = path.join(dir, 'site'), dl = path.join(dir, 'dl'), prof = path.join(dir, 'profile');
  for (const d of [site, dl]) fs.mkdirSync(d); fs.copyFileSync(VIEWER, path.join(site, 'viewer.html')); fs.writeFileSync(path.join(site, 'blank.html'), '<!doctype html><title>blank</title>');
  const srv = http.createServer((q, r) => fs.readFile(path.join(site, path.basename(new URL(q.url, 'http://x').pathname) || 'index.html'), (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': { '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf' }[path.extname(q.url)] || 'text/html' }); r.end(e ? '' : b); })).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const ch = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', '--disable-background-networking', '--window-size=1500,950', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' }), gone = new Promise(r => ch.once('exit', r));
  const port = await until(() => { try { return fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { return 0; } }, 'the browser to start');
  const api = `http://127.0.0.1:${port}/json/`, web = `http://127.0.0.1:${srv.address().port}/`;
  async function open(url) {
    const t = await (await fetch(api + 'new?about:blank', { method: 'PUT' })).json(), ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; }); let id = 0; const wait = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { wait.get(m.id)(m); wait.delete(m.id); } };
    const send = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const run = async (fn, ...a) => { const r = await send('Runtime.evaluate', { expression: typeof fn === 'string' ? fn : `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('in the page: ' + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
    await send('Page.enable'); await send('DOM.enable'); await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
    await send('Page.navigate', { url }); await until(() => run("document.readyState === 'complete' && location.href !== 'about:blank'"), url); await sleep(900);
    const page = {
      run, send, front: () => send('Page.bringToFront'), close: async () => { await fetch(api + 'close/' + t.id); await sleep(150); },
      toast: () => run("document.getElementById('toast').textContent"),
      async pdf(file) {
        await page.front(); const o = await send('Runtime.evaluate', { expression: "document.getElementById('fileInput')" }); await send('DOM.setFileInputFiles', { files: [file], objectId: o.result.result.objectId });
        await until(() => run(n => document.getElementById('title').textContent === n && document.body.classList.contains('loaded') && document.getElementById('progress').style.display === 'none', path.basename(file, '.pdf')), 'the PDF to open', 30000); await sleep(400);
      },
      async note(text) {   // on the page showing, which must be a cover, so that there is only one
        await page.front(); await run(() => document.getElementById('markBtn').click()); await until(() => run("!document.getElementById('note').hidden && !document.getElementById('noteText').hidden"), 'the note to open');
        await run(t => { const x = document.getElementById('noteText'); x.value = t; x.dispatchEvent(new Event('input')); document.getElementById('noteDone').click(); }, text); await sleep(500);
      },
      notes: () => run(() => { const d = JSON.parse(localStorage.getItem('fbanim:notes') || '{"c":{},"p":{}}'), o = []; for (const k of Object.values(d.c)) for (const q of Object.values(k.pages)) o.push(q.t); for (const q of Object.values(d.p)) if (!q.x) o.push(q.t); return [...new Set(o)].sort(); })
    };
    return page;
  }
  return { dir, site, dl, web, open, offline() { srv.close(); srv.closeAllConnections(); }, async stop() { ch.kill(); await Promise.race([gone, sleep(4000)]); srv.close(); srv.closeAllConnections(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch {} } };
}

// The LuxFolio folder, played by the browser's private file system, so that nobody has to choose one
const LUX = `const lux = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('lux', { create: true });
  const put = async (d, n, t) => { const w = await (await d.getFileHandle(n, { create: true })).createWritable(); await w.write(t); await w.close(); };
  const get = async () => { try { return await (await (await (await lux()).getFileHandle('LuxFolio notes.txt')).getFile()).text(); } catch { return ''; } };`;
const inLux = body => `(async () => { ${LUX} ${body} })()`;
const readFile = p => p.run(inLux('return get()')), writeFile = (p, t) => p.run(inLux(`await put(await lux(), 'LuxFolio notes.txt', ${JSON.stringify(t)})`));
async function link(b) {
  const p = await b.open(b.web + 'viewer.html');
  await p.run(inLux(`const d = await lux(), db = await new Promise(r => { const q = indexedDB.open('flipbookVideos', 1); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('v', 'readwrite'); t.objectStore('v').put(d, 'notes|dir'); t.oncomplete = r; })`)); await p.close();
}
const has = (p, text, what) => until(async () => (await readFile(p)).includes(text), what);

const TESTS = {
  async windows(b) {   // opened from disk, as people do
    const one = path.join(b.dir, 'One.pdf'), two = path.join(b.dir, 'Two.pdf'); makePdf(one, 6); makePdf(two, 8); const url = pathToFileURL(path.join(b.site, 'viewer.html')).href;
    const A = await b.open(url), B = await b.open(url);
    // seen now and then when many new browsers start at once: the browser itself keeps two separate stores, so nothing can be shared
    await A.run("localStorage.setItem('probe', '1')"); await until(() => B.run("localStorage.getItem('probe') === '1'"), 'the browser to share its storage between two windows (try again: this is before LuxFolio does anything)'); await A.run("localStorage.removeItem('probe')");
    await A.pdf(one); await A.note('from window A'); await A.run(() => document.querySelector('#rateBar button[data-n="4"]').click());
    await B.pdf(two); await B.note('from window B'); await B.run(() => document.querySelector('#rateBar button[data-n="2"]').click());
    check((await B.notes()).join() === 'from window A,from window B', 'both notes are kept, got: ' + await B.notes());
    const kept = await B.run(() => [Object.values(JSON.parse(localStorage.getItem('fbanim:rates'))).sort().join(), Object.keys(JSON.parse(localStorage.getItem('fbanim:splits'))).length].join(' ')); check(kept === '2,4 2', 'both ratings and both layouts are kept, got: ' + kept);
    // the same note, open in both: the window where nothing was typed must not put the old words back
    await B.pdf(one); await B.run(() => document.getElementById('markBtn').click()); await A.note('changed in A'); await B.front(); await B.run(() => document.getElementById('noteDone').click()); await sleep(400);
    check((await B.notes()).join() === 'changed in A,from window B', 'the newer words are kept, got: ' + await B.notes());
  },
  async olderfile(b) {
    const f = path.join(b.dir, 'Long.pdf'); makePdf(f, 6); await link(b); let p = await b.open(b.web + 'viewer.html');
    await p.pdf(f); await has(p, 'LUXFOLIO_NOTES', 'the file to be made'); const older = await readFile(p); await p.note('keep me'); await has(p, 'keep me', 'the note to reach the file'); await p.close();
    p = await b.open(b.web + 'blank.html'); await writeFile(p, older); await p.close();
    p = await b.open(b.web + 'viewer.html'); await has(p, 'keep me', 'the note to be put back in the file'); check((await p.notes()).join() === 'keep me', 'the note is still in the browser');
    // but a note deleted on one computer goes from the other, which still has it when it next looks
    const other = await p.run("localStorage.getItem('fbanim:notes')"); await p.pdf(f); await p.run(() => document.getElementById('markBtn').click()); await sleep(200); await p.run(() => document.getElementById('noteDel').click());
    await until(async () => !(await readFile(p)).includes('keep me'), 'the note to leave the file'); await p.close();
    const asOther = async why => { let q = await b.open(b.web + 'blank.html'); await q.run(t => localStorage.setItem('fbanim:notes', t), other); await q.close(); q = await b.open(b.web + 'viewer.html'); await until(async () => !(await q.notes()).length, why); check(!(await readFile(q)).includes('keep me'), why + ' (file)'); return q; };
    p = await asOther('a deleted note stays deleted');
    // and so do notes that were cleared all at once
    await p.pdf(f); await p.note('clear me'); await has(p, 'clear me', 'the second note to reach the file'); const late = (await p.run("localStorage.getItem('fbanim:notes')"));
    await p.run(() => { document.getElementById('clearBtn').click(); document.getElementById('clrHist').checked = false; document.getElementById('clrNotes').checked = true; document.getElementById('clrGo').click(); });
    await until(async () => !(await readFile(p)).includes('clear me'), 'the notes to be cleared from the file'); await until(() => p.run("!document.getElementById('clearDlg').open"), 'clearing to finish'); await p.close();
    p = await b.open(b.web + 'blank.html'); await p.run(t => localStorage.setItem('fbanim:notes', t), late); await p.close(); p = await b.open(b.web + 'viewer.html'); await until(async () => !(await p.notes()).length, 'cleared notes stay cleared'); check(!(await readFile(p)).includes('clear me'), 'cleared notes stay out of the file');
  },
  async folders(b) {   // a file and a backup from 1.21.3, with folder names in them
    await link(b); const old = '// old\n//\nLUXFOLIO_NOTES=(' + JSON.stringify({ v: 2, i: 'abc123', docs: { 'fbanim:X.pdf:10': { title: 'X', pages: { 1: { t: 'an old note', at: 5 } } } }, pf: 'SecretMain', fl: { at: 1, s: { 1: { n: 'SecretMain', l: '' } } }, sp: {}, lib: {}, rt: { 'fbanim:X.pdf:10': 3 }, hid: { at: 1, list: ['SecretHidden'] }, an: {}, ad: null }) + ');\n';
    let p = await b.open(b.web + 'blank.html'); await writeFile(p, old); await p.run(inLux(`await put(await (await lux()).getDirectoryHandle('LuxFolio backups', { create: true }), 'LuxFolio notes 2026-01-02 0304.txt', ${JSON.stringify(old)})`));
    await p.run(() => localStorage.setItem('fbanim:hidden', JSON.stringify({ at: 9, list: ['SecretHere'] }))); await p.close(); p = await b.open(b.web + 'viewer.html');
    const all = () => p.run(inLux("const o = [await get()]; for await (const [n, h] of (await (await lux()).getDirectoryHandle('LuxFolio backups')).entries()) o.push(await (await h.getFile()).text()); return o"));
    await until(async () => !(await readFile(p)).includes('Secret'), 'folder names to leave the file'); const t = await all(); check(t.length > 1 && t.every(x => !x.includes('Secret')), 'no folder names in the file or its backups'); check(t.every(x => x.includes('an old note') && x.includes('"rt":{"fbanim:X.pdf:10":3}')), 'notes and ratings are still in all of them');
    check(await p.run("localStorage.getItem('fbanim:hidden').includes('SecretHere')"), 'this computer still knows its own hidden folders');
  },
  async downloads(b) {
    const mark = "window.RAN = 1; LUXFOLIO_NOTES=({v:2,i:'abc',docs:{'fbanim:X.pdf:10':{title:'X',pages:{1:{t:'beside',at:5}}}}});", put = d => { d = path.join(b.dir, d); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(VIEWER, path.join(d, 'viewer.html')); fs.writeFileSync(path.join(d, 'LuxFolio notes.txt'), mark); return pathToFileURL(path.join(d, 'viewer.html')).href; };
    const A = await b.open(put('Downloads')); check(!await A.run('window.RAN'), 'a notes file in Downloads is not run'); check(await A.run("document.getElementById('ndirSay').textContent.includes('Downloads folder')"), 'Settings says why');
    const B = await b.open(put('Downloads/LuxFolio')); check(await B.run('window.RAN'), 'one in a folder of its own still is'); check((await B.notes()).join() === 'beside', 'and its notes are read');
  },
  async notes(b) {   // nothing written is ever lost without a word
    const a = path.join(b.dir, 'a'), c = path.join(b.dir, 'c'); fs.mkdirSync(a); fs.mkdirSync(c); makePdf(path.join(a, 'Doc.pdf'), 6); makePdf(path.join(c, 'Doc.pdf'), 7); const K = 'fbanim:Doc.pdf:' + fs.statSync(path.join(a, 'Doc.pdf')).size;
    await link(b); let p = await b.open(b.web + 'viewer.html'); await p.pdf(path.join(a, 'Doc.pdf')); await p.note('first words'); await has(p, 'first words', 'the note to reach the file');
    // a computer whose clock is two days ahead changed it; words written here afterwards still win
    const ahead = await p.run(() => Date.now() + 2 * 864e5), t = await readFile(p); await p.close(); p = await b.open(b.web + 'blank.html');
    await writeFile(p, t.replace(/"t":"first words","at":\d+/, '"t":"from the fast clock","at":' + ahead)); await p.close();
    p = await b.open(b.web + 'viewer.html'); await until(async () => (await p.notes()).join() === 'from the fast clock', 'the change from the other computer'); await p.pdf(path.join(a, 'Doc.pdf'));
    await p.run(() => document.getElementById('markBtn').click()); await p.run(() => { const x = document.getElementById('noteText'); x.value = 'written here since'; x.dispatchEvent(new Event('input')); document.getElementById('noteDone').click(); });
    await has(p, 'written here since', 'the newest words to reach the file'); check((await p.notes()).join() === 'written here since', 'the newest words win, got: ' + await p.notes());
    // removed straight after it was made, while the file is still being written
    await p.run(() => { document.getElementById('btnBack').click(); }); await sleep(700); await p.run(() => document.getElementById('markBtn').click()); await sleep(60);
    await p.run(() => document.getElementById('noteDel').click()); await sleep(2500); check((await p.notes()).join() === 'written here since', 'a bookmark removed at once stays removed, got: ' + await p.notes());
    // the PDF is saved again, so its size changes: its notes are offered, and brought across
    await p.pdf(path.join(c, 'Doc.pdf')); check((await p.toast()).includes('Another version'), 'the notes of the other version are mentioned, got: ' + await p.toast());
    await p.run(() => document.getElementById('notesBtn').click()); await p.run(() => [...document.querySelectorAll('#notesList button')].find(x => x.textContent.startsWith('Bring')).click()); await sleep(300);
    check(await p.run(() => document.querySelector('#notesList .tx').textContent) === 'written here since', 'the note is in the new version'); await until(async () => { const f = await readFile(p); return f.includes('written here since') && !f.includes('"' + K + '":{"title":"Doc","pages"'); }, 'the move to reach the file');
  },
  async clocks(b) {   // a note written after others were deleted on a computer whose clock is ahead is not taken for one of them
    const f = path.join(b.dir, 'Doc.pdf'); makePdf(f, 6); const K = 'fbanim:Doc.pdf:' + fs.statSync(f).size, ahead = Date.now() + 2 * 864e5; await link(b);
    const id = await (async () => { const p = await b.open(b.web + 'viewer.html'); await p.pdf(f); await p.note('to be deleted'); await has(p, 'to be deleted', 'the first note'); await p.run(() => document.getElementById('markBtn').click()); await p.run(() => document.getElementById('noteDel').click()); const t = await until(async () => { const t = await readFile(p); return !t.includes('to be deleted') && /"d":\{"\w+":\d+/.test(t) && t; }, 'the deletion to reach the file'); await p.close(); return t; })();
    for (const [what, text] of [['one note', id.replace(/("d":\{"\w+":)\d+/, '$1' + ahead)], ['all notes', id.replace(/"w":\d+/, '"w":' + ahead)]]) {
      check(text !== id, 'the clock to be put ahead'); let p = await b.open(b.web + 'blank.html'); await writeFile(p, text); await p.run(() => localStorage.removeItem('fbanim:notes')); await p.close();
      p = await b.open(b.web + 'viewer.html'); await p.pdf(f); await sleep(500);
      await p.run(() => { const m = FileSystemFileHandle.prototype, was = m.createWritable; m.createWritable = async function (...a) { window.SAVING = true; await new Promise(r => setTimeout(r, 1200)); return was.apply(this, a); }; });   // a slow disk: the words are typed while the empty bookmark is still being saved
      await p.run(() => document.getElementById('markBtn').click()); await until(() => p.run('window.SAVING'), 'the bookmark to be on its way to the file');
      await p.run(t => { const x = document.getElementById('noteText'); x.value = t; x.dispatchEvent(new Event('input')); document.getElementById('noteDone').click(); }, 'new after ' + what); await has(p, 'new after ' + what, 'the new note to reach the file'); await sleep(600); await p.close();
      p = await b.open(b.web + 'blank.html'); await p.run(inLux(`await put(await lux(), 'LuxFolio notes-LAPTOP.txt', ${JSON.stringify(text)})`)); await p.close();
      p = await b.open(b.web + 'viewer.html'); await until(() => p.run(inLux("for await (const n of (await lux()).keys()) if (n.includes('LAPTOP')) return false; return true")), 'the extra copy to be taken in');
      check((await readFile(p)).includes('new after ' + what) && (await p.notes()).includes('new after ' + what), 'the new note to be kept after deleting ' + what + ', K=' + K); await p.close();
    }
  },
  async newfile(b) {   // PDFs added to a folder since LuxFolio last looked through it
    const a = path.join(b.dir, 'Doc.pdf'), other = path.join(b.dir, 'Other.pdf'); makePdf(a, 6); makePdf(other, 4); makePdf(path.join(b.site, 'Late.pdf'), 5); makePdf(path.join(b.site, 'Doc.pdf'), 8);
    const add = n => `await (async n => { const L = await (await navigator.storage.getDirectory()).getDirectoryHandle('Mags', { create: true }), d = await L.getDirectoryHandle('New', { create: true }), h = await d.getFileHandle(n, { create: true }), w = await h.createWritable(); await w.write(await (await fetch(n)).blob()); await w.close(); window.H = h; window.L = L; })('${n}');`;
    let p = await b.open(b.web + 'viewer.html'); await p.run(`(async () => { ${add('Doc.pdf')} const db = await new Promise(r => { const q = indexedDB.open('flipbookVideos', 1); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('v', 'readwrite'); t.objectStore('v').put(window.L, 'lib|dir'); t.oncomplete = r; }); })()`); await p.close();
    p = await b.open(b.web + 'viewer.html'); await p.run(() => document.getElementById('tabLib').click()); await until(() => p.run("document.querySelectorAll('#libGrid .rcard').length === 1"), 'the library'); const title = t => until(() => p.run(t => document.getElementById('title').textContent === t && document.getElementById('progress').style.display === 'none', t), t + ' to open');
    await p.run(`(async () => { ${add('Late.pdf')} window.showOpenFilePicker = async () => [window.H]; document.getElementById('chooseBtn').click(); })()`); await title('Late'); await sleep(400);
    await p.run(() => document.getElementById('whereBtn').click()); await until(() => p.run("document.getElementById('whereDlg').open"), 'the window that says where it is'); const w = await p.run("document.getElementById('whereList').innerText"); check(!w.includes('is not in') && w.includes('New'), 'a new PDF in your folders to be found there, got: ' + w); await p.run(() => document.getElementById('whereX').click());
    // a PDF of the same name that is not the same one opens at its start, not at the old one's note
    await p.pdf(a); await p.run(() => { const i = document.getElementById('pageInput'); i.value = 6; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }); await sleep(2500); await p.note('on the last page'); await p.pdf(other); await p.run(() => { window.confirm = () => { window.ASKED = true; return false; }; document.getElementById('notesBtn').click(); document.getElementById('ntAll').click(); }); await sleep(300);
    await p.run(() => [...document.querySelectorAll('#notesList button')].find(x => x.textContent.includes('on the last page')).click()); await title('Doc'); await sleep(1800); check(await p.run('window.ASKED'), 'to be asked whether it is a newer version'); check(await p.run("document.getElementById('pageInput').value") === '1', 'the other PDF to open at its start, got page ' + await p.run("document.getElementById('pageInput').value"));
  },
  async library(b) {   // where each PDF is, duplicates, and files that cannot be read
    let p = await b.open(b.web + 'viewer.html');
    await p.run(async () => {
      const root = await navigator.storage.getDirectory(), L = await root.getDirectoryHandle('Mags', { create: true }), put = async (path, text) => { const parts = path.split('/'), n = parts.pop(); let d = L; for (const q of parts) d = await d.getDirectoryHandle(q, { create: true }); const w = await (await d.getFileHandle(n, { create: true })).createWritable(); await w.write(text); await w.close(); };
      await put('Cars/One.pdf', '%PDF same'); await put('Old/Deep/One.pdf', '%PDF same'); await put('Old/One (1).pdf', '%PDF same'); await put('Cars/Two.pdf', '%PDF two of them'); await put('Old/Two.pdf', '%PDF two'); await put('Three.pdf', '%PDF three is alone here'); await put('Old/Odd.pdf', '%PDF diff');
      const db = await new Promise(r => { const q = indexedDB.open('flipbookVideos', 1); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('v', 'readwrite'); t.objectStore('v').put(L, 'lib|dir'); t.oncomplete = r; });
    }); await p.close(); p = await b.open(b.web + 'viewer.html'); await p.run(() => document.getElementById('tabLib').click()); await until(() => p.run("document.querySelectorAll('#libGrid .rcard').length === 7"), 'the library');
    const card = await p.run(() => { const c = [...document.querySelectorAll('#libGrid .rcard')].find(x => x.dataset.path === '1:/Cars/One.pdf'); const o = [c.querySelector('.go').title, c.querySelector('.loc').textContent]; c.querySelector('.loc').click(); return o; });
    check(card[0].includes('In Mags › Cars') && card[0].includes('In Mags › Old › Deep') && card[1] === '2 copies', 'hovering says where both are, got: ' + card); await until(() => p.run("document.getElementById('whereDlg').open"), 'the window that says where it is');
    const where = () => p.run(() => [...document.querySelectorAll('#whereList .p')].map(x => x.textContent).join('|')); check((await where()).split('|').length === 4, 'both copies, and two of the same size with other names, got: ' + await where());
    await p.run(() => document.querySelector('#whereList button').click()); const say = async t => { await p.run(t => { document.getElementById('winPath').value = t; document.getElementById('winGo').click(); }, t); return p.run("document.getElementById('winSay').textContent"); };
    check((await say('hello')).includes('Windows location'), 'nonsense is refused'); check((await say('D:\\Other')).includes('called “Mags”'), 'the wrong folder is refused'); check(await say('"D:\\PDFs\\Mags\\"') === '', 'the right one is taken');
    await until(async () => (await where()).split('|').includes('D:\\PDFs\\Mags\\Old\\Deep'), 'full Windows locations'); await p.run(() => document.getElementById('whereX').click());
    await p.run(() => document.getElementById('dupBtn').click()); const d = await p.run(() => [...document.querySelectorAll('#libGrid .dup')].map(x => x.querySelectorAll('.place').length)); check(d.join() === '4,2', 'four of one size, and two versions of Two.pdf, got: ' + d);
    const cmp = () => p.run(() => document.querySelector('.cmp').textContent); await p.run(() => document.querySelector('.cmp').click()); await until(async () => (await cmp()).startsWith('Not identical'), 'the odd one of the same size to be noticed');
    await p.run(async () => { const L = await (await navigator.storage.getDirectory()).getDirectoryHandle('Mags'); await (await L.getDirectoryHandle('Old')).removeEntry('Odd.pdf'); }); await p.run(() => document.getElementById('libFresh').click()); await sleep(900);
    await p.run(() => document.querySelector('.cmp').click()); await until(async () => (await cmp()).includes('Identical'), 'true copies to be confirmed');
    check(!(await p.run("Object.keys(localStorage).filter(k => k !== 'fbanim:folders').some(k => localStorage[k].includes('D:'))")), 'the Windows location is kept in one place only');
    // a file that cannot be read says so
    await p.run(() => { const f = new File(['x'], 'Gone.pdf'); f.arrayBuffer = () => Promise.reject(new DOMException('x', 'NotReadableError')); const t = new DataTransfer(); Object.defineProperty(t, 'files', { value: [f] }); const e = new Event('drop', { bubbles: true, cancelable: true }); e.dataTransfer = t; document.dispatchEvent(e); });
    await until(async () => (await p.toast()).includes('could not be read'), 'a message about the unreadable file');
  },
  async touch(b) {   // two fingers zoom and never turn the page; one finger still turns it
    const f = path.join(b.dir, 'Touch.pdf'); makePdf(f, 12); const p = await b.open(b.web + 'viewer.html'); await p.pdf(f);
    const T = (type, ...pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }), at = () => p.run("document.getElementById('pageInput').value"), pct = () => p.run("document.getElementById('zoomBar').hidden ? 0 : parseInt(document.getElementById('zoomPct').textContent)");
    const drag = async (from, to, n = 10) => { for (let i = 1; i <= n; i++) { await T('touchMove', ...from.map((a, k) => [a[0] + (to[k][0] - a[0]) * i / n, a[1] + (to[k][1] - a[1]) * i / n])); await sleep(16); } };
    await p.run(() => { const i = document.getElementById('pageInput'); i.value = 6; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }); await sleep(2000); const was = await at(), one = () => p.run("document.getElementById('bookWrap').getBoundingClientRect().toJSON()");
    // fingers land one after the other, the first of them moving already, then spread
    const box = await one(), y = box.y + box.height / 2, x = box.x + box.width * .75, spot = b0 => [(x - b0.x) / b0.width, (y - b0.y) / b0.height];
    await T('touchStart', [x - 40, y]); await sleep(320); await drag([[x - 40, y]], [[x - 70, y]], 4); await T('touchStart', [x - 70, y], [x + 70, y]); await drag([[x - 70, y], [x + 70, y]], [[x - 210, y], [x + 210, y]]); const big = await pct(), s0 = spot(box), s1 = spot(await one());
    check(big > 240 && big < 330, 'three times the distance to be about three times the size, got: ' + big); check(Math.hypot(s0[0] - s1[0], s0[1] - s1[1]) < .04, 'the spot between the fingers to stay put, got: ' + s0 + ' then ' + s1);
    // one finger lifts, and the other goes on moving the page
    const b1 = await one(); await T('touchEnd', [x - 210, y]); await drag([[x - 210, y]], [[x - 150, y + 60]], 5); const b2 = await one(); check(b2.x - b1.x > 40 && b2.y - b1.y > 40, 'the finger left to move the page, got: ' + (b2.x - b1.x) + ', ' + (b2.y - b1.y)); await T('touchEnd'); await sleep(900); check(await at() === was, 'the page not to turn, got: ' + was + ' then ' + await at());
    await T('touchStart', [x - 200, y], [x + 200, y]); await drag([[x - 200, y], [x + 200, y]], [[x - 40, y], [x + 40, y]]); await T('touchEnd'); await sleep(1200); check(await pct() === 0 && await p.run("document.getElementById('bookWrap').style.transform") === 'none', 'pinching right in to go back to the whole page, got: ' + await pct()); check(await at() === was, 'still the same page');
    await T('touchStart', [x + 60, y]); await sleep(400); await drag([[x + 60, y]], [[box.x + box.width * .1, y]], 12);   /* held first: page-flip takes the first 250 ms for a swipe, and one ending just then may not turn */ await T('touchEnd'); await sleep(2200); check(await at() !== was, 'one finger to turn the page as before'); const now = await at();
    await T('touchStart', [x - 100, y], [x + 100, y]); await T('touchEnd'); await sleep(1200); check(await at() === now && await pct() === 0, 'two fingers that do not move to do nothing');
  },
  async settings(b) {   // what is seldom needed is folded away, until it is needed
    const f = path.join(b.dir, 'Set.pdf'); makePdf(f, 6); let p = await b.open(b.web + 'viewer.html'); await p.pdf(f); const menu = () => p.run(() => document.getElementById('menuBtn').click()), open = () => p.run("[...document.querySelectorAll('#menu details.sect')].map(d => d.open ? 1 : 0).join('')");
    await menu(); check(await open() === '0000', 'four folded parts, got: ' + await open()); const h = await p.run("document.getElementById('menu').scrollHeight"); check(h < 720, 'Settings to fit a laptop, got: ' + h);
    const was = await p.run("document.getElementById('pageInput').value"); await p.run(() => document.querySelector('#foldSect summary').focus()); for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', text: type === 'keyDown' ? ' ' : undefined, windowsVirtualKeyCode: 32 }); await sleep(900);
    check(await open() === '0100' && await p.run("document.getElementById('pageInput').value") === was, 'the space bar to open Folders and not turn the page, got: ' + await open()); check(await p.run("document.getElementById('ldirBtn').offsetHeight > 0"), 'the folder button to show');
    // opening one closes the other, and the one just opened is in view, even when a long one above it has gone
    await p.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 620, deviceScaleFactor: 1, mobile: false }); await sleep(500); if (await p.run("document.getElementById('menu').hidden")) await menu();
    for (const [i, want] of [[3, '0001'], [0, '1000'], [1, '0100'], [2, '0010']]) { await p.run(i => document.querySelectorAll('#menu details.sect > summary')[i].click(), i); await sleep(250); check(await open() === want, 'only the one just opened to be open, wanted ' + want + ', got: ' + await open()); check(await p.run(i => { const s = document.querySelectorAll('#menu details.sect > summary')[i].getBoundingClientRect(), m = document.getElementById('menu').getBoundingClientRect(); return s.top >= m.top - 1 && s.bottom <= m.bottom + 1; }, i), 'its heading to be in view, number ' + i); }
    await p.run(() => document.querySelectorAll('#menu details.sect > summary')[2].click()); await sleep(100); check(await open() === '0000', 'a second click to fold it away'); await p.close();
    // the browser has been cleared, and the LuxFolio file is found again without its folder
    p = await b.open(b.web + 'blank.html'); await p.run(() => localStorage.setItem('fbanim:notes', JSON.stringify({ i: 'abc123', c: {}, p: {} }))); await p.close(); p = await b.open(b.web + 'viewer.html'); await menu(); check(await open() === '0100', 'Folders to open by itself when it needs you, got: ' + await open());
  },
  async memory(b) {   // pages far from the one being read are let go, and come back
    const f = path.join(b.dir, 'Long.pdf'); makePdf(f, 60); const p = await b.open(b.web + 'viewer.html'); await p.pdf(f); const go = n => p.run(n => { const i = document.getElementById('pageInput'); i.value = n; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, n);
    const drawn = () => p.run(() => [...document.querySelectorAll('#bookWrap .page')].map((x, i) => x.querySelector('canvas') ? i : -1).filter(i => i >= 0)); await until(async () => (await drawn()).length >= 5, 'the first pages'); await go(40); await until(async () => { const d = await drawn(); return d.length && Math.min(...d) >= 28 && d.includes(39); }, 'the first pages to be let go'); 
    await go(1); await until(async () => (await drawn()).includes(0), 'the cover to be drawn again'); check(await p.run(() => { const c = document.querySelector('#bookWrap .page canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] < 90 && d[i + 3] > 200) return true; return false; }), 'and it has its words on it');
  },
  async web(b) {   // the web version: installs, opens with no internet, and leaves nothing of itself in a shareable copy
    const app = path.join(path.dirname(VIEWER), '..', 'docs', 'app'), pdf = path.join(b.dir, 'Web.pdf'); makePdf(pdf, 6); for (const f of fs.readdirSync(app)) fs.copyFileSync(path.join(app, f), path.join(b.site, f));
    const m = JSON.parse(fs.readFileSync(path.join(app, 'manifest.webmanifest'), 'utf8')); check(m.icons.every(i => fs.existsSync(path.join(app, i.src))), 'the app icons to exist');
    let p = await b.open(b.web); await until(() => p.run("!!navigator.serviceWorker.controller"), 'the web version to be kept in the browser');
    check(await p.run("caches.open('luxfolio-app').then(c => c.keys()).then(k => k.length)") === 5, 'all five files to be kept');
    // a new version that only half arrives leaves the whole of the old one in place
    const at = n => path.join(b.site, n), page = fs.readFileSync(at('index.html'), 'utf8'), sw = fs.readFileSync(at('sw.js'), 'utf8'), icon = fs.readFileSync(at('icon.png')); fs.writeFileSync(at('index.html'), page + '<!-- half -->'); fs.writeFileSync(at('sw.js'), sw + '\n// newer'); fs.rmSync(at('icon.png'));
    await p.run(async () => { const g = await navigator.serviceWorker.ready; await new Promise(ok => { g.onupdatefound = () => { const w = g.installing; w.onstatechange = () => { if (['redundant', 'activated'].includes(w.state)) ok(); }; }; g.update().catch(() => {}); setTimeout(ok, 6000); }); });
    check(!await p.run("caches.match('./').then(r => r.text()).then(t => t.includes('<!-- half -->'))"), 'a half-finished update to change nothing'); fs.writeFileSync(at('index.html'), page); fs.writeFileSync(at('sw.js'), sw); fs.writeFileSync(at('icon.png'), icon);
    await p.close(); b.offline();
    p = await b.open(b.web); await p.pdf(pdf); check(await p.run("document.getElementById('pageCount').textContent") === 'of 6', 'a PDF to open with no internet');
    await p.run(() => document.getElementById('shareBtn').click()); const f = await until(() => fs.readdirSync(b.dl).find(x => x.endsWith('.html')), 'the copy to be saved'); await sleep(300);
    const t = fs.readFileSync(path.join(b.dl, f), 'utf8'); check(!t.includes('rel="manifest"') && !t.includes('src="web.js"'), 'nothing of the web version in a shareable copy');
  },
  async share(b) {   // downloads.htm is a part Chrome fetches for itself, not something LuxFolio saved
    const small = path.join(b.dir, 'Small.pdf'), big = path.join(b.dir, 'Big.pdf'); makePdf(small, 6); makePdf(big, 2, 351 * 1048576); const p = await b.open(b.web + 'viewer.html'), go = () => p.run(() => { document.getElementById('toast').textContent = ''; document.getElementById('shareBtn').click(); });
    await p.pdf(small); await go(); const f = await until(() => fs.readdirSync(b.dl).find(x => x.endsWith('.html')), 'the copy to be saved'); await sleep(300);
    const c = await b.open(pathToFileURL(path.join(b.dl, f)).href); await until(() => c.run("document.body.classList.contains('shared') && document.getElementById('pageCount').textContent === 'of 6'"), 'the copy to open with its pages'); check(!await c.run("document.body.innerText.includes('Where is this PDF')"), 'nothing about folders in the copy'); await c.close();
    await p.run(() => document.getElementById('guideBtn').click()); await until(() => p.run("document.querySelector('#coverLayer iframe') && !document.getElementById('coverLayer').className && document.querySelector('#coverLayer iframe').contentDocument?.body?.classList.contains('loaded')"), 'the Guide to open'); await p.run(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' })));
    await p.pdf(big); await go(); await until(async () => (await p.toast()).startsWith('Too big'), 'a PDF that is too big to be refused'); const all = fs.readdirSync(b.dl).filter(x => !x.startsWith('downloads.htm')); check(all.length === 1, 'no empty copy was saved, got: ' + all);
  }
};

if (!BROWSER) { console.error('Chrome or Edge was not found. Set LUX_BROWSER to where it is.'); process.exit(2); }
const names = args.length ? args : Object.keys(TESTS); for (const n of names) if (!TESTS[n]) { console.error('No such test: ' + n + '. There are: ' + Object.keys(TESTS).join(', ')); process.exit(2); }
let bad = 0;
const queue = [...names], one = async n => {
  const t0 = Date.now(); let b, err; try { b = await start(n); await TESTS[n](b); } catch (e) { err = e; bad++; } finally { if (b) await b.stop(); }
  console.log((err ? 'FAIL ' : 'ok   ') + n + '  ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s' + (err ? '\n     ' + err.message : ''));
};
await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await one(queue.shift()); }));   // six browsers at once: more only slow each other down
process.exit(bad ? 1 : 0);
