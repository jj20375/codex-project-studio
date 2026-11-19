/** @file 以 esbuild 把 studio-kit 打包成單一檔案 studio.mjs，執行時依賴全部打包在內；typescript 由使用者專案提供，不打包。 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 套件資料夾。 */
const here = dirname(fileURLToPath(import.meta.url));

/** 打包 CLI；outfile 讓測試輸出到暫存資料夾。 @param {{ outfile?: string }} [options] 輸出位置。 @returns {Promise<{ outfile: string; version: string }>} 輸出位置與版本。 */
export async function buildStudio({ outfile = resolve(here, 'dist/studio.mjs') } = {}) {
  const { version } = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8'));
  await build({
    entryPoints: [resolve(here, 'src/bin.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: ['typescript'],
    define: { STUDIO_VERSION: JSON.stringify(version) },
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    banner: {
      js: [
        '#!/usr/bin/env node',
        `// studio ${version}：專案規範檢查工具，由 Codex Project Studio 產生；請勿手動修改，升級時整個檔案替換。`,
        "import { createRequire as __studioCreateRequire } from 'node:module';",
        'const require = __studioCreateRequire(import.meta.url);',
      ].join('\n'),
    },
  });
  return { outfile, version };
}

// 不使用頂層 await：測試以 tsx 的 CJS 載入器 require 本檔，頂層 await 無法轉換
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildStudio().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
