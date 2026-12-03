const { contextBridge, ipcRenderer } = require('electron');
const call = async (name, ...args) => { const r = await ipcRenderer.invoke(name, ...args); if (!r.ok) throw new Error(r.error); return r.value; };
contextBridge.exposeInMainWorld('water', {
  getState: () => call('get-state'), add: (amount, day) => call('add-water', amount, day), remove: id => call('remove-water', id),
  saveSettings: value => call('save-settings', value), preview: placement => call('preview-reminder', placement),
  dismiss: snooze => call('dismiss-reminder', snooze), closePreview: () => call('close-preview'), export: () => call('export-data'), import: () => call('import-data'),
  subscribe: fn => { const listener = (_event, data) => fn(data); ipcRenderer.on('state-changed', listener); return () => ipcRenderer.removeListener('state-changed', listener); }
});
