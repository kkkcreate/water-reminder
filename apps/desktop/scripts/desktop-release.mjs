import { readFileSync } from 'node:fs';
import { releaseInfo } from '../../../scripts/release/artifacts.mjs';

const json = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));

// 两个平台的实际安装版本由各自的 Tauri 配置决定，不跟随网页版本。
export function desktopRelease(platform = process.platform) {
  if (!['win32', 'darwin'].includes(platform)) throw new Error('不支持的桌面系统');
  const mac = platform === 'darwin';
  const config = json(mac ? 'src-tauri/tauri.macos.conf.json' : 'src-tauri/tauri.conf.json');
  const notes = json(mac ? 'config/release-notes.macos.json' : 'config/release-notes.json');
  const info = releaseInfo(mac ? 'macos' : 'windows', config, notes);
  if (mac && info.pubkey === json('src-tauri/tauri.conf.json').plugins.updater.pubkey) {
    throw new Error('请使用对应系统的独立更新公钥');
  }
  return info;
}
