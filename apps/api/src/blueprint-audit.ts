/** @file 靜態檢查專案結構及 TypeScript 規範，只讀取工作區，不載入或執行專案程式。 */
import { lstat, realpath, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, matchesGlob, posix, resolve } from 'node:path';
import ts from 'typescript';
import { blueprintLock, type BlueprintManifest } from './blueprint-validation';
import { collectProjectFiles } from './project-files';
import { findDuplicateUi, type UiSource } from './ui-duplication';

type Rule = 'structure' | 'naming' | 'comments' | 'style' | 'boundaries' | 'duplication';
export interface AuditFinding {
  /** 對應可設定的檢查項目。 */ rule: Rule;
  /** 專案相對路徑。 */ path: string;
  /** 原始碼行數，整份檔案的問題可省略。 */ line?: number;
  /** 可修正的具體問題。 */ message: string;
  /** 經藍圖核准的例外及其理由。 */ exception?: { reason: string; approvedBy: string };
}

const namePatterns = {
  'kebab-case': /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
  PascalCase: /^[A-Z][a-zA-Z0-9]*$/,
  camelCase: /^[a-z][a-zA-Z0-9]*$/,
};

/** 在驗收及版本比較中驗證實體專案路徑，拒絕工作區或專案根目錄連結。 */
export async function auditRoot({ workspace, id }: { workspace: string; id: string }) {
  const root = resolve(await realpath(workspace), id, 'project');
  if (await realpath(root) !== root || !(await lstat(root)).isDirectory()) throw new Error('找不到有效的專案工作區');
  return root;
}

/** 只讀實體專案下的普通檔案，不解析連結或無限制載入大型檔案。 */
export async function readAuditFile({ root, path }: { root: string; path: string }) {
  const target = resolve(root, path);
  if (!target.startsWith(root + '/') || await realpath(target) !== target) throw new Error('檔案路徑無效');
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 768 * 1024) throw new Error('檔案不可讀取或超過檢查大小');
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read({ buffer });
    if (bytesRead !== info.size) throw new Error('檔案大小已變更');
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead));
  } finally { await file.close(); }
}

/** 逐檔判斷可自動檢查的規範；註解語意與功能測試列為待驗證。 */
export async function auditBlueprint({ root, manifest, required, fixed = new Map() }: {
  root: string; manifest: BlueprintManifest; required: string[]; fixed?: ReadonlyMap<string, string>;
}) {
  const files = await collectProjectFiles(root);
  const paths = new Set(files.map(file => file.path));
  const findings: AuditFinding[] = [];
  const skipped: string[] = [];
  const totals: Record<Rule, number> = { structure: required.length + manifest.rules.directories.length, naming: 0, comments: 0, style: 0, boundaries: 0, duplication: 0 };
  /** 1.1.0 以前發布的藍圖快照沒有這個設定，視為不檢查。 */
  const duplication = manifest.rules.duplication ?? { include: [], minRepeats: 3 };
  /** 跨檔比對重複 UI，所有檔案讀完後才分析。 */
  const uiSources: UiSource[] = [];
  const add = (finding: AuditFinding) => {
    const exception = manifest.exceptions.find(entry => entry.rule === finding.rule && entry.path === finding.path);
    findings.push(exception ? { ...finding, exception: { reason: exception.reason, approvedBy: exception.approvedBy } } : finding);
  };
  for (const path of required) {
    if (!paths.has(path)) add({ rule: 'structure', path, message: '缺少藍圖要求的檔案' });
  }

  for (const path of manifest.rules.directories) {
    const directory = resolve(root, path);
    const valid = await lstat(directory).then(async info => info.isDirectory() && await realpath(directory) === directory).catch(() => false);
    if (!valid) add({ rule: 'structure', path, message: '缺少藍圖要求的資料夾' });
  }

  for (const { path } of files) {
    const matches = (pattern: string) => matchesGlob(path, pattern);
    const convention = manifest.rules.naming.find(rule => matches(rule.include));
    if (convention) {
      totals.naming++;
      const name = basename(path).split('.')[0];
      if (!namePatterns[convention.style].test(name)) add({ rule: 'naming', path, message: `檔名須使用 ${convention.style}` });
    }
    const comments = manifest.rules.comments.some(matches);
    const style = manifest.rules.style.some(matches);
    const boundaries = manifest.rules.boundaries.filter(rule => matches(rule.from));
    const tsconfig = path.split('/').at(-1) === 'tsconfig.json' && manifest.rules.style.length > 0;
    const duplicate = /\.[jt]sx$/.test(path) && duplication.include.some(matches);
    if (!comments && !style && !boundaries.length && !tsconfig && !duplicate && !fixed.has(path)) continue;
    let text: string;
    try { text = await readAuditFile({ root, path }); }
    catch { skipped.push(path); continue; }
    if (fixed.has(path) && text !== fixed.get(path)) {
      add({ rule: 'structure', path, message: path === blueprintLock ? '版本紀錄與聊天鎖定的藍圖不一致' : '固定設定檔與鎖定版本不一致' });
    }
    if (comments) {
      totals.comments++;
      if (!/^\/\*\* @file [^\r\n]+\*\//.test(text)) add({ rule: 'comments', path, line: 1, message: '第一行須有 @file 文件註解' });
    }
    if (style || tsconfig) {
      totals.style++;
      if (/[ \t]+$/m.test(text) || (text.length > 0 && !text.endsWith('\n'))) add({ rule: 'style', path, message: '移除行尾空白並保留檔案結尾換行' });
      if (tsconfig && ts.parseConfigFileTextToJson(path, text).config?.compilerOptions?.strict !== true) {
        add({ rule: 'style', path, message: 'tsconfig 須明確啟用 strict' });
      }
    }
    if (duplicate) { totals.duplication++; uiSources.push({ path, text }); }
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    if (boundaries.length) totals.boundaries++;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if (comments) {
        const parent = node.parent;
        const documented = (ts.isPropertySignature(node) || ts.isMethodSignature(node)) && (ts.isInterfaceDeclaration(parent) || ts.isTypeLiteralNode(parent)) ||
          ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
            declaration.initializer && ts.isCallExpression(declaration.initializer) &&
            ts.isIdentifier(declaration.initializer.expression) && ['useState', 'useRef', 'useReducer'].includes(declaration.initializer.expression.text)) ||
          ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
        if (documented && !ts.getJSDocCommentsAndTags(node).length) add({ rule: 'comments', path, line, message: '補上用途或契約的文件註解' });
      }
      if (style && node.kind === ts.SyntaxKind.AnyKeyword) add({ rule: 'style', path, line, message: '請使用明確型別或 unknown' });
      if (style && (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node)) && node.parameters.length > 1) {
        add({ rule: 'style', path, line, message: '多個參數請改用具名物件' });
      }
      const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier :
        ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require') ? node.arguments[0] : undefined;
      if (specifier && ts.isStringLiteral(specifier)) {
        const dependency = specifier.text.startsWith('.') ? posix.normalize(posix.join(posix.dirname(path), specifier.text)) : specifier.text;
        const stem = dependency.replace(/\.[cm]?jsx?$/, '');
        const candidates = [dependency, stem + '.ts', stem + '.tsx'];
        if (boundaries.some(rule => candidates.some(candidate => matchesGlob(candidate, rule.forbid)))) {
          add({ rule: 'boundaries', path, line, message: `這一層不可引用 ${specifier.text}` });
        }
      }
      ts.forEachChild(node, visit);
    }
    ts.forEachChild(source, visit);
  }
  for (const { occurrences } of findDuplicateUi({ sources: uiSources, minRepeats: duplication.minRepeats })) {
    const [first, ...others] = occurrences;
    const listed = others.slice(0, 5).map(item => `${item.path}:${item.line}`).join('、') + (others.length > 5 ? ' 等' : '');
    add({ rule: 'duplication', path: first.path, line: first.line, message: `相同的 UI 結構出現 ${occurrences.length} 次（另見 ${listed}），請抽成元件或改用陣列 map 渲染` });
  }
  return {
    checkedAt: new Date().toISOString(), totals,
    failed: Object.fromEntries(Object.keys(totals).map(rule => [rule, findings.filter(finding => finding.rule === rule && !finding.exception).length])),
    findings: findings.slice(0, 300), findingsCount: findings.length,
    skipped: skipped.slice(0, 300), skippedCount: skipped.length,
    manual: ['註解是否清楚解釋用途、限制與原因', '外觀相似但寫法不同的重複介面（重複 UI 檢查只比對 TSX 的靜態結構，不含 .astro 與動態樣式）','執行專案的型別檢查、建置及測試指令', '部署啟動與業務情境驗收'],
  };
}
