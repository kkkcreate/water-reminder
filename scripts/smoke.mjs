import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const executable = fileURLToPath(new URL('../dist/qingyin.exe', import.meta.url));
const child = spawn(executable, ['--smoke-test'], { windowsHide: true, stdio: 'inherit' });
child.on('error', error => {
  console.error(`无法运行界面检查，请先执行 npm run build：${error.message}`);
  process.exitCode = 1;
});
child.on('exit', code => { process.exitCode = code ?? 1; });
