/** @file 打包後 studio.mjs 的進入點：先確認 Node 版本再載入 CLI（版本不足時 hook 以結束碼 1 放行，不擋 Claude Code）；以 process.exitCode 結束，確保輸出完整寫出；並提供自身路徑（import.meta.url）給 studio upgrade 安裝到專案。 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { minimumNodeMajor, versionGateExitCode } from './version';
const gate = versionGateExitCode({ major: Number(process.versions.node.split('.')[0]), argv: process.argv.slice(2) });
if (gate !== null) {
  process.stderr.write(`studio 需要 Node.js ${minimumNodeMajor} 以上，目前是 ${process.versions.node}${gate === 1 ? '；未阻擋本次操作' : ''}\n`);
  process.exitCode = gate;
} else {
  const { main } = await import('./cli');
  process.exitCode = await main({
    argv: process.argv.slice(2),
    io: {
      cwd: process.cwd(),
      stdout: text => { process.stdout.write(text); },
      stderr: text => { process.stderr.write(text); },
      color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
      readStdin: () => readFileSync(0, 'utf8'),
      binaryPath: fileURLToPath(import.meta.url),
    },
  });
}

export {};
