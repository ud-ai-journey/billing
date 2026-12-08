// The offline app: runs the server inside a desktop window. Everything stays on this computer.
import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { portFree, start } from '../server/start.ts';

const here = dirname(fileURLToPath(import.meta.url));
// A fixed port keeps the sign-in and the bill in progress across restarts.
const FIRST_PORT = 47615;

let running: { stop(): Promise<void> } | null = null;
let window: BrowserWindow | null = null;

async function run() {
  const data = process.env.BILLING_DATA || app.getPath('userData');
  const documents = process.env.BILLING_DATA || join(app.getPath('documents'), 'Boutique Billing');
  const copyDir = join(documents, 'copies');
  let port = FIRST_PORT;
  while (!(await portFree(port, '127.0.0.1')) && port < FIRST_PORT + 20) port++;

  process.env.MIGRATIONS_DIR = join(here, 'migrations');
  process.chdir(here); // the web files are found relative to this folder
  running = await start({ port, host: '127.0.0.1', database: join(data, 'database'), webDir: join(here, 'web'), copyDir });

  const home = `http://localhost:${port}`;
  window = new BrowserWindow({
    width: 1366, height: 860, minWidth: 900, minHeight: 640, show: false, backgroundColor: '#f8f6f8',
    title: 'Boutique Billing',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.once('ready-to-show', () => { window!.maximize(); window!.show(); });
  window.on('closed', () => { window = null; });

  // Only WhatsApp links leave the app; everything else stays inside it.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://wa.me/')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${home}/`)) event.preventDefault();
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open data copies folder', click: () => void shell.openPath(copyDir) },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
  ]));

  await window.loadURL(home);
  if (process.env.BILLING_SELFTEST) await selfTest(window, process.env.BILLING_SELFTEST);
}

/** Used when building: proves the packaged app starts, bills and prints, then exits. */
async function selfTest(win: BrowserWindow, out: string) {
  const result = await win.webContents.executeJavaScript(`(async () => {
    const post = (p, b) => fetch('/api' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
    const setup = await post('/setup', { shopName: 'Self Test Boutique', ownerName: 'Tester', username: 'tester', password: 'self-test-only-1', gstin: '36ABCDE1234F1Z5', address: 'Test street' });
    const made = await post('/products', { name: 'Cotton Kurti', category: 'Kurtis', hsnCode: '6204', variants: [{ size: 'M', price: 89900, quantity: 3 }] });
    const bill = await post('/bills', { requestKey: crypto.randomUUID(), customer: { mobile: '9876543210', name: 'Meena' }, items: [{ variantId: made.variants[0].id, quantity: 1 }], payments: [{ method: 'cash', amount: 89900 }] });
    location.hash = '/bills/' + bill.id;
    location.reload();
    return { setup: !!setup.recoveryCode, invoice: bill.invoice_no, error: bill.error };
  })()`);
  await new Promise((r) => setTimeout(r, 2500));
  await writeFile(join(out, 'invoice.pdf'), await win.webContents.printToPDF({ preferCSSPageSize: true }));
  await writeFile(join(out, 'screen.png'), (await win.webContents.capturePage()).toPNG());
  // Open the label dialog and print it too.
  await win.webContents.executeJavaScript(`(async () => {
    location.hash = '/products';
    await new Promise(r => setTimeout(r, 900));
    [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Label').click();
    await new Promise(r => setTimeout(r, 900));
  })()`);
  await writeFile(join(out, 'labels.pdf'), await win.webContents.printToPDF({ preferCSSPageSize: true }));
  await writeFile(join(out, 'result.json'), JSON.stringify(result));
  app.quit();
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // two copies on one database could damage it
} else {
  app.on('second-instance', () => { window?.restore(); window?.focus(); });
  app.whenReady().then(run).catch((error) => {
    dialog.showErrorBox('Boutique Billing could not start', String(error?.message ?? error));
    app.exit(1);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (!running) return;
    // Save a last data copy and close the database cleanly before leaving.
    event.preventDefault();
    const closing = running;
    running = null;
    void closing.stop().finally(() => app.quit());
  });
}
