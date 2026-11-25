// UI harness: boots the real app, seeds a local account, captures screenshots
process.argv.push('--no-sandbox');
const { app, BrowserWindow } = require('electron');
const path = require('path'), fs = require('fs');
const OUT = '/tmp/shots'; fs.mkdirSync(OUT, { recursive: true });
app.commandLine.appendSwitch('no-sandbox');
app.setPath('userData', '/tmp/maypen-ui-data');
const dataDir = '/tmp/maypen-ui-data/data'; fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify([{ id: 'a1', name: 'Maypen', displayName: 'Maypen Cybersecurity', email: 'admin@maypencs.net', color: '#B6FF3B', signature: 'Your Name\nMaypen Cybersecurity · maypencs.net\n@MaypenCS', saveSent: true, smtpSameAuth: true,
  imap: { host: '127.0.0.1', port: 1143, security: 'none', user: 'admin@maypencs.net' }, smtp: { host: '127.0.0.1', port: 2525, security: 'none' }, imapPass: 'b64:' + Buffer.from('local-test-pass').toString('base64'), smtpPass: '' }]));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ minimizeToTray: false, undoSendSeconds: 2 }));
try { fs.unlinkSync(path.join(dataDir, 'listcache.json')); } catch {}
require('../src/main.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  await wait(1500);
  const win = BrowserWindow.getAllWindows()[0];
  win.setSize(1440, 900); win.show();
  win.webContents.on('console-message', (e) => { const m = e.message || e; if (/error/i.test(String(e.level ?? '')) || /Uncaught|Error/.test(String(m))) console.log('[renderer]', m); });
  const js = s => win.webContents.executeJavaScript(s);
  const shot = async n => { const img = await win.webContents.capturePage(); fs.writeFileSync(`${OUT}/${n}.png`, img.toPNG()); console.log('shot', n); };
  const steps = JSON.parse(process.env.STEPS || '[]');
  await wait(4500);
  for (const [kind, arg] of steps) {
    if (kind === 'shot') await shot(arg);
    else if (kind === 'js') { try { const r = await js(arg); if (r !== undefined) console.log('js ->', JSON.stringify(r).slice(0, 300)); } catch (e) { console.log('js error', e.message); } }
    else if (kind === 'wait') await wait(arg);
  }
  app.exit(0);
});
