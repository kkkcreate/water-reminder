import { readFileSync } from 'node:fs';

const json = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));

// 两个平台的实际安装版本由各自的 Tauri 配置决定，不跟随网页版本。
export function desktopRelease(platform = process.platform) {
  if (!['win32', 'darwin'].includes(platform)) throw new Error('不支持的桌面系统');
  const mac = platform === 'darwin';
  const config = json(mac ? 'src-tauri/tauri.macos.conf.json' : 'src-tauri/tauri.conf.json');
  const notes = json(mac ? 'config/release-notes.macos.json' : 'config/release-notes.json');
  const version = config.version;
  if (!/^\d+\.\d+\.\d+$/.test(version) || notes.version !== version || !Array.isArray(notes.notes) ||
      !notes.notes.length || notes.notes.some(note => typeof note !== 'string' || !note.trim())) {
    throw new Error('请为当前系统填写对应版本的更新说明');
  }
  const pubkey = config.plugins.updater.pubkey;
  if (!pubkey || (mac && pubkey === json('src-tauri/tauri.conf.json').plugins.updater.pubkey)) {
    throw new Error('请使用对应系统的独立更新公钥');
  }
  return { version, pubkey, tag: (mac ? 'macos-v' : 'v') + version, notes: notes.notes };
}
