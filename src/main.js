const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, powerMonitor, screen, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { Store } = require('./store');
const { dateKey, totalFor, goalFor, ReminderClock, validateSettings, inWindow } = require('./domain');
let mainWindow, reminderWindow, tray, store, clock, watcher, quitting = false, displayMonitor = 'starting';
const smoke = process.argv.includes('--smoke-test');
if (smoke) app.setPath('userData', path.join(app.getPath('temp'), 'water-reminder-smoke'));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showMain());
  app.whenReady().then(start).catch(e => { dialog.showErrorBox('轻饮 · 无法启动', e.message); app.exit(1); });
}
function options() { return { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }; }
function secure(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
}
function showMain() { if (!mainWindow) return; if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
function snapshot() {
  const settings = store.data.settings;
  const blocked = clock.blockers.size > 0;
  const met = settings.stopAtGoal && totalFor(store.data, dateKey()) >= goalFor(store.data, dateKey());
  return { ...store.data, runtime: { due: clock.due, blocked, active: settings.enabled && !blocked && !met && inWindow(new Date(), settings), met, displayMonitor, packaged: app.isPackaged, recovered: store.recovered } };
}
function publish() { for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('state-changed', snapshot()); }
function closeReminder() { if (reminderWindow && !reminderWindow.isDestroyed()) reminderWindow.close(); }
function remind(preview = false, placement = store.data.settings.placement) {
  if (reminderWindow && !reminderWindow.isDestroyed()) { if (!preview) return; closeReminder(); }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = 390, height = 370;
  const x = placement === 'corner' ? area.x + area.width - width - 20 : area.x + Math.round((area.width - width) / 2);
  const y = placement === 'corner' ? area.y + area.height - height - 20 : area.y + Math.round((area.height - height) / 2);
  const win = new BrowserWindow({ width, height, x, y, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, backgroundColor: '#f6faf7', webPreferences: options() });
  reminderWindow = win; secure(win);
  win.loadFile(path.join(__dirname, 'ui/reminder.html'), { query: { preview: String(preview) } });
  win.once('ready-to-show', () => win.showInactive());
  const timeout = setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 120000);
  win.on('closed', () => { clearTimeout(timeout); if (reminderWindow === win) reminderWindow = null; });
}
function block(reason, value) { clock.block(reason, value); if (value) closeReminder(); publish(); }
function monitorDisplay() {
  const script = app.isPackaged ? path.join(process.resourcesPath, 'power-monitor.ps1') : path.join(__dirname, 'power-monitor.ps1');
  watcher = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-ParentPid', String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  watcher.stdout.on('data', chunk => {
    buffer += chunk.toString(); const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    for (const line of lines) {
      if (line === 'READY') { displayMonitor = 'ready'; publish(); }
      if (line === 'OFF') block('display', true);
      if (line === 'ON') block('display', false);
    }
  });
  watcher.stderr.on('data', chunk => fs.appendFileSync(path.join(app.getPath('userData'), 'power-monitor.log'), chunk));
  const failed = () => { displayMonitor = 'unavailable'; block('monitor-unavailable', true); };
  watcher.on('error', failed); watcher.on('exit', () => { if (!quitting) failed(); });
}
function loginOptions(enabled) { return { openAtLogin: enabled, path: process.execPath, args: ['--autostart'], name: 'QingYinWaterReminder' }; }
async function start() {
  app.setAppUserModelId('com.qingyin.water');
  store = new Store(app.getPath('userData')); clock = new ReminderClock(store.data.settings);
  if (app.isPackaged) store.data.settings.autoStart = app.getLoginItemSettings(loginOptions(false)).openAtLogin;
  mainWindow = new BrowserWindow({ width: 1240, height: 860, minWidth: 980, minHeight: 720, show: false, title: '轻饮 · 喝水提醒', backgroundColor: '#f5f7f9', autoHideMenuBar: true, webPreferences: options() });
  secure(mainWindow); mainWindow.loadFile(path.join(__dirname, 'ui/index.html'));
  mainWindow.once('ready-to-show', () => { if (!process.argv.includes('--autostart')) mainWindow.show(); });
  mainWindow.on('close', e => { if (!quitting) { e.preventDefault(); mainWindow.hide(); } });
  const icon = nativeImage.createFromPath(path.join(__dirname, 'ui/icon.png'));
  tray = new Tray(icon); tray.setToolTip('轻饮 · 记得喝水');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: '打开轻饮', click: showMain }, { label: '记录 250 ml', click: () => { try { store.add(250); clock.reset(); closeReminder(); publish(); } catch (e) { dialog.showErrorBox('记录失败', e.message); } } }, { type: 'separator' }, { label: '退出轻饮', click: () => { quitting = true; app.quit(); } }]));
  tray.on('double-click', showMain);
  const handle = (channel, fn) => ipcMain.handle(channel, async (event, ...args) => {
    if (![mainWindow?.webContents, reminderWindow?.webContents].includes(event.sender)) throw new Error('请求来源无效');
    try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message }; }
  });
  handle('get-state', snapshot);
  handle('add-water', (amount, day) => { store.add(amount, day); if (!day || day === dateKey()) { clock.reset(); closeReminder(); } publish(); return snapshot(); });
  handle('remove-water', id => { store.remove(id); publish(); return snapshot(); });
  handle('save-settings', value => {
    const s = validateSettings(value), old = store.data.settings;
    if (s.autoStart !== old.autoStart && !app.isPackaged) throw new Error('请在安装版中设置开机启动');
    if (s.autoStart !== old.autoStart) {
      app.setLoginItemSettings(loginOptions(s.autoStart));
      if (app.getLoginItemSettings(loginOptions(s.autoStart)).openAtLogin !== s.autoStart) throw new Error('开机启动设置未生效，请检查 Windows 启动应用设置');
    }
    try { store.settings(s); } catch (e) { if (app.isPackaged) app.setLoginItemSettings(loginOptions(old.autoStart)); throw e; }
    clock.settings = s; clock.reset(); closeReminder(); publish(); return snapshot();
  });
  handle('preview-reminder', placement => { if (!['center', 'corner'].includes(placement)) throw new Error('提醒位置无效'); remind(true, placement); });
  handle('dismiss-reminder', snooze => { clock.reset(Date.now(), snooze ? 10 : store.data.settings.interval); closeReminder(); publish(); });
  handle('close-preview', closeReminder);
  handle('export-data', async () => {
    const result = await dialog.showSaveDialog(mainWindow, { defaultPath: `轻饮备份-${dateKey()}.json`, filters: [{ name: 'JSON 备份', extensions: ['json'] }] });
    if (!result.canceled) { fs.writeFileSync(result.filePath, JSON.stringify(store.data, null, 2)); return true; } return false;
  });
  handle('import-data', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: '轻饮 JSON 备份', extensions: ['json'] }] });
    if (result.canceled) return false;
    const imported = store.validate(JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8')));
    const confirm = await dialog.showMessageBox(mainWindow, { type: 'question', buttons: ['取消', '恢复备份'], defaultId: 0, cancelId: 0, message: `恢复 ${imported.records.length} 条饮水记录？`, detail: '这会替换当前记录与设置。当前数据会另存为恢复前备份，开机启动设置保持当前状态。' });
    if (confirm.response !== 1) return false;
    fs.copyFileSync(store.file, `${store.file}.before-import-${Date.now()}`);
    imported.settings.autoStart = store.data.settings.autoStart;
    store.mutate(() => { store.data = imported; }); clock.settings = store.data.settings; clock.reset(); closeReminder(); publish(); return true;
  });
  powerMonitor.on('suspend', () => block('suspend', true)); powerMonitor.on('resume', () => block('suspend', false));
  powerMonitor.on('lock-screen', () => block('lock', true)); powerMonitor.on('unlock-screen', () => block('lock', false));
  monitorDisplay();
  setInterval(() => {
    const locked = powerMonitor.getSystemIdleState(300) === 'locked';
    if (locked !== clock.blockers.has('lock')) block('lock', locked);
    if (clock.tick(Date.now(), totalFor(store.data, dateKey()), goalFor(store.data, dateKey()))) remind();
    publish();
  }, 10000).unref();
  if (smoke) {
    mainWindow.webContents.on('did-finish-load', async () => {
      try {
        if (app.isPackaged) {
          for (let i = 0; i < 60 && displayMonitor === 'starting'; i++) await new Promise(r => setTimeout(r, 250));
          if (displayMonitor !== 'ready') throw new Error('安装包显示状态监听未启动');
          const text = await mainWindow.webContents.executeJavaScript('document.body.innerText');
          if (!text.includes('今日饮水')) throw new Error('安装包主界面未加载');
          fs.writeFileSync(path.join(app.getPath('userData'), 'package-check.json'), JSON.stringify({ ok: true, displayMonitor, executable: process.execPath, at: new Date().toISOString() }));
        } else {
          await require('../tests/electron-smoke').check({ mainWindow, getReminder: () => reminderWindow, getDisplay: () => displayMonitor, trigger: () => remind(), block, getClock: () => clock });
        }
        console.log('SMOKE_OK', displayMonitor); quitting = true; app.quit();
      } catch (e) { console.error(e); quitting = true; app.exit(1); }
    });
  }
}
app.on('before-quit', () => { quitting = true; watcher?.kill(); });
app.on('window-all-closed', () => {});
