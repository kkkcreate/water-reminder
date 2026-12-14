import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function artifactNames(platform, version) {
  if (!['windows', 'macos'].includes(platform) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('平台或版本格式无效');
  }
  const mac = platform === 'macos';
  const tag = (mac ? 'macos-v' : 'v') + version;
  const prefix = 'qingyin-' + version;
  const updater = prefix + (mac ? '-macos-arm64.app.tar.gz' : '-windows-x64.msi');
  return {
    tag, updater, signature: updater + '.sig', sums: 'SHA256SUMS-' + tag + '.txt',
    other: prefix + (mac ? '-macos-arm64.dmg' : '.exe')
  };
}

export function releaseInfo(platform, config, notes) {
  const { version } = config;
  const names = artifactNames(platform, version);
  if (notes.version !== version || !Array.isArray(notes.notes) || !notes.notes.length ||
      notes.notes.some(note => typeof note !== 'string' || !note.trim())) {
    throw new Error('请为当前系统填写对应版本的更新说明');
  }
  const pubkey = config.plugins.updater.pubkey;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(pubkey || '')) throw new Error('更新公钥格式无效');
  return { platform, version, pubkey, notes: notes.notes, ...names };
}

// 同时检查更新包和签名中的可信注释，防止旧包配上新版本号。
export function verifyUpdate(archive, { pubkey, version }) {
  const decodeLines = text => Buffer.from(text, 'base64').toString('utf8').trim().split(/\r?\n/);
  const key = Buffer.from(decodeLines(pubkey)[1] || '', 'base64');
  const [, encoded, comment, global] = decodeLines(readFileSync(archive + '.sig', 'utf8'));
  const signature = Buffer.from(encoded || '', 'base64');
  if (key.length !== 42 || signature.length !== 74 || signature.toString('ascii', 0, 2) !== 'ED' ||
      !signature.subarray(2, 10).equals(key.subarray(2, 10)) || !comment?.startsWith('trusted comment: ') || !global) {
    throw new Error('更新签名格式或公钥不匹配');
  }
  const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.subarray(10).toString('base64url') }, format: 'jwk' });
  const trusted = comment.slice('trusted comment: '.length);
  const digest = createHash('blake2b512').update(readFileSync(archive)).digest();
  const signedComment = Buffer.concat([signature.subarray(10), Buffer.from(trusted)]);
  const versions = trusted.split('\t').filter(item => item.startsWith('version:'));
  if (!verify(null, digest, publicKey, signature.subarray(10)) ||
      !verify(null, signedComment, publicKey, Buffer.from(global, 'base64')) ||
      versions.length !== 1 || versions[0] !== 'version:' + version) throw new Error('更新签名或版本校验失败');
}

export function checksums(directory, names) {
  return names.map(name => {
    const path = join(directory, name);
    if (!lstatSync(path).isFile()) throw new Error('发布附件必须是普通文件 ' + name);
    const data = readFileSync(path);
    if (!data.length) throw new Error('发布文件为空 ' + name);
    return { name, size: data.length, hash: createHash('sha256').update(data).digest('hex') };
  });
}

export function finalize(directory, release) {
  const { other, updater, signature, sums } = release;
  const files = checksums(directory, [other, updater, signature]);
  verifyUpdate(join(directory, updater), release);
  writeFileSync(join(directory, sums), files.map(f => f.hash + '  ' + f.name + '\n').join(''));
  return files.concat(checksums(directory, [sums]));
}
