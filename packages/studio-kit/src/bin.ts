/** @file 打包後 studio.mjs 的進入點：先確認 Node 版本再載入 CLI；以 process.exitCode 結束，確保輸出完整寫出。 */
import { readFileSync } from 'node:fs';
const major = Number(process.versions.node.split('.')[0]);
if (major < 24) {
  process.stderr.write(`studio 需要 Node.js 24 以上，目前是 ${process.versions.node}\n`);
  process.exitCode = 2;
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
    },
  });
}

export {};
