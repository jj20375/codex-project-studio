/** @file 判定檔案所屬分層並檢查分層間的引用限制；純函式，引用由 imports.ts 擷取，只比對路徑與名稱。 */
import { posix } from 'node:path';
import { globMatcher } from './glob';
import { extractImports, languageOf } from './imports';
import type { Finding, TextOf } from './types';
import type { Conventions } from './validation';

/** TS/JS 相對引用省略副檔名時依序嘗試的副檔名。 */
const resolveExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

/** 依賴檢查結果。 */
export interface BoundaryResult {
  /** 違反分層限制的引用。 */ findings: Finding[];
  /** 屬於受限分層但副檔名不支援解析引用的檔案數。 */ unsupported: number;
}

/** 列出檔案所屬的全部分層；一個檔案可同時屬於多層，每層的限制都要遵守。 @param input 路徑與分層定義。 @returns 分層名稱。 */
export function layersOf({ path, layers }: { path: string; layers: Conventions['layers'] }): string[] {
  return Object.entries(layers).filter(([, layer]) => globMatcher(layer.include)(path)).map(([name]) => name);
}

/** 跳脫正規式特殊字元。 @param value 原文。 @returns 跳脫後文字。 */
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 以 * 為萬用字元比對模組或命名空間名稱，其餘字元照字面比對。 @param input 名稱與樣式。 @returns 是否符合任一樣式。 */
export function moduleMatches({ name, patterns }: { name: string; patterns: readonly string[] }): boolean {
  return patterns.some(pattern => new RegExp(`^${pattern.split('*').map(escapeRegex).join('.*')}$`).test(name));
}

/** 把 TS/JS 相對引用換算成專案路徑：依序嘗試原路徑、補副檔名、.js 換成 TS 副檔名、index 檔；都找不到時回傳原路徑供 glob 比對。 @param input 引用所在檔案、引用文字與專案檔案集合。 @returns 專案相對路徑。 */
export function resolveScriptPath({ from, specifier, files }: { from: string; specifier: string; files: ReadonlySet<string> }): string {
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  const stem = base.replace(/\.[cm]?jsx?$/, '');
  const candidates = [
    base,
    ...resolveExtensions.map(extension => base + extension),
    ...resolveExtensions.map(extension => stem + extension),
    ...resolveExtensions.map(extension => `${base}/index${extension}`),
  ];
  return candidates.find(candidate => files.has(candidate)) ?? base;
}

/** 把 Python 相對引用（.x、..a.b）換算成專案路徑，嘗試模組檔與套件 __init__.py；都不存在時回傳模組路徑本身（例如沒有 __init__.py 的命名空間套件），讓 app/repositories/** 這類 glob 仍能比對。 @param input 引用所在檔案、引用文字與專案檔案集合。 @returns 專案相對路徑。 */
export function resolvePythonPath({ from, specifier, files }: { from: string; specifier: string; files: ReadonlySet<string> }): string {
  const dots = /^\.*/.exec(specifier)?.[0].length ?? 0;
  let directory = posix.dirname(from);
  for (let level = 1; level < dots; level++) directory = posix.dirname(directory);
  const rest = specifier.slice(dots).split('.').filter(Boolean).join('/');
  const base = rest ? posix.join(directory, rest) : directory;
  const candidates = rest ? [`${base}.py`, posix.join(base, '__init__.py')] : [posix.join(base, '__init__.py')];
  return candidates.find(candidate => files.has(candidate)) ?? (rest ? base : candidates[0]);
}

/** 檢查受限分層的檔案是否引用被禁止的分層。 @param input 規範、要檢查的檔案、全部檔案集合與讀檔函式。 @returns 違規與未支援檔案數。 */
export function checkBoundaries({ conventions, files, allFiles, text }: {
  conventions: Conventions; files: readonly string[]; allFiles: ReadonlySet<string>; text: TextOf;
}): BoundaryResult {
  const { layers, boundaries } = conventions;
  const findings: Finding[] = [];
  let unsupported = 0;
  if (!boundaries.length) return { findings, unsupported };
  for (const path of files) {
    const own = layersOf({ path, layers });
    const active = boundaries.filter(boundary => own.includes(boundary.from));
    if (!active.length) continue;
    const language = languageOf(path);
    if (!language) {
      unsupported++;
      continue;
    }
    const source = text(path);
    if (source === undefined) continue;
    for (const ref of extractImports({ path, text: source }) ?? []) {
      const target = ref.kind === 'path'
        ? (language === 'python' ? resolvePythonPath : resolveScriptPath)({ from: path, specifier: ref.specifier, files: allFiles })
        : null;
      const targetLayers = target ? layersOf({ path: target, layers }) : [];
      for (const boundary of active) {
        const hit = boundary.forbid.some(name => (target ? targetLayers.includes(name) : moduleMatches({ name: ref.specifier, patterns: layers[name].modules ?? [] })));
        if (hit) findings.push({ rule: 'boundaries', path, line: ref.line, layer: boundary.from, message: `${boundary.message}（引用 ${ref.specifier}）` });
      }
    }
  }
  return { findings, unsupported };
}
