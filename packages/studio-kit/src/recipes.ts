/** @file 範本載入（含佔位符與條件的關聯檢查）、參數解析與變更清單；純函式，讀檔與檔案是否存在由呼叫端注入，不寫入任何檔案。 */
import { planInsert } from './insert';
import { recipesDirectory } from './lock';
import { camelFromKebab, kebabFromCamel, nameCases, type NameVariants } from './names';
import { evaluateWhen, parseWhen, placeholdersIn, renderTemplate, type ParamValues, type Placeholder } from './template';
import { parseRecipe, type ConfigError, type Conventions, type ParseResult, type Recipe } from './validation';

/** 載入並驗證完成的範本。 */
export interface LoadedRecipe {
  /** 驗證後的 recipe.json。 */ recipe: Recipe;
  /** 範本資料夾內的檔案（相對路徑 → 文字）。 */ templates: ReadonlyMap<string, string>;
}

/** 產生功能前計算出的變更清單；寫入與輸出都依此進行。 */
export interface RecipePlan {
  /** 要新增的檔案與內容。 */ create: Array<{ path: string; text: string }>;
  /** 將插入的程式碼（未加縮排的原始內容）。 */ inserts: Array<{ path: string; marker: string; text: string }>;
  /** 內容已存在而略過的插入。 */ skipped: Array<{ path: string; marker: string; reason: string }>;
  /** 需要手動處理的插入：找不到檔案或標記、標記重複。 */ manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  /** 已存在、不會覆蓋的新增目標。 */ conflicts: string[];
  /** 每個要修改的檔案的原內容與套用全部插入後的內容，寫入時用來比對與還原。 */ edits: Array<{ path: string; before: string; after: string }>;
  /** 渲染後的後續提示。 */ next: string[];
}

/** 佔位符種類。 */
type Scope = Placeholder['scope'];
/** 全部佔位符種類。 */
const allScopes: readonly Scope[] = ['name', 'param', 'project'];

/** 專案層級的佔位符值：variables 加上規範名稱。 @param conventions 規範。 @returns {{project.*}} 的值。 */
export function projectValues(conventions: Conventions): Record<string, string> {
  return { ...conventions.variables, name: conventions.name };
}

/** 載入範本：驗證 recipe.json、資料夾名稱、範本檔是否存在、佔位符與 when 條件，所有錯誤一次列出。 @param input 範本代號、範本資料夾內容與規範。 @returns 載入結果。 */
export function loadRecipe({ id, files, conventions }: { id: string; files: ReadonlyMap<string, string>; conventions: Conventions }): ParseResult<LoadedRecipe> {
  const source = files.get('recipe.json');
  if (source === undefined) return { value: null, errors: [{ path: 'recipe.json', message: '缺少 recipe.json' }] };
  const parsed = parseRecipe(source);
  if (!parsed.value) return { value: null, errors: parsed.errors };
  const recipe = parsed.value;
  const errors: ConfigError[] = [];
  if (recipe.id !== id) errors.push({ path: 'recipe.json:id', message: `範本代號須與資料夾名稱 ${id} 相同` });
  const known: Record<'param' | 'project', ReadonlySet<string>> = {
    param: new Set(Object.keys(recipe.params)),
    project: new Set(Object.keys(projectValues(conventions))),
  };
  /** 檢查文字中的佔位符是否都能對應到值。 */
  const scan = ({ text, path, scopes }: { text: string; path: string; scopes: readonly Scope[] }) => {
    for (const placeholder of placeholdersIn(text)) {
      const allowed = scopes.includes(placeholder.scope) && (placeholder.scope === 'name'
        ? (nameCases as readonly string[]).includes(placeholder.key)
        : known[placeholder.scope].has(placeholder.key));
      if (!allowed) errors.push({ path, message: `未知或不允許的佔位符 ${placeholder.text}` });
    }
  };
  /** 檢查 when 條件引用的參數與型別。 */
  const checkWhen = ({ when, path }: { when: string | undefined; path: string }) => {
    if (when === undefined) return;
    const condition = parseWhen(when);
    const param = Object.hasOwn(recipe.params, condition.param) ? recipe.params[condition.param] : undefined;
    if (!param) errors.push({ path, message: `條件引用了未宣告的參數 ${condition.param}` });
    else if (condition.kind === 'flag' && param.type !== 'boolean') errors.push({ path, message: `${condition.param} 不是是非參數，請改用 ${condition.param}=值` });
    else if (condition.kind === 'equals' && param.type === 'boolean') errors.push({ path, message: `${condition.param} 是是非參數，請改用 ${condition.param} 或 !${condition.param}` });
    else if (condition.kind === 'equals' && param.type === 'enum' && !param.values.includes(condition.value)) errors.push({ path, message: `${condition.value} 不是 ${condition.param} 的選項` });
  };
  recipe.files.forEach((file, index) => {
    const template = files.get(file.template);
    if (template === undefined) errors.push({ path: `recipe.json:files[${index}].template`, message: `找不到範本檔 ${file.template}` });
    else scan({ text: template, path: file.template, scopes: allScopes });
    scan({ text: file.target, path: `recipe.json:files[${index}].target`, scopes: allScopes });
    checkWhen({ when: file.when, path: `recipe.json:files[${index}].when` });
  });
  recipe.inserts.forEach((insert, index) => {
    scan({ text: insert.target, path: `recipe.json:inserts[${index}].target`, scopes: allScopes });
    scan({ text: insert.text, path: `recipe.json:inserts[${index}].text`, scopes: allScopes });
    checkWhen({ when: insert.when, path: `recipe.json:inserts[${index}].when` });
  });
  recipe.next.forEach((note, index) => scan({ text: note, path: `recipe.json:next[${index}]`, scopes: allScopes }));
  for (const [key, param] of Object.entries(recipe.params)) {
    if (param.type === 'string' && param.default !== undefined) scan({ text: param.default, path: `recipe.json:params.${key}.default`, scopes: ['name', 'project'] });
  }
  return errors.length ? { value: null, errors } : { value: { recipe, templates: files }, errors: [] };
}

/** 從專案檔案載入全部範本：依資料夾分組、只處理有 recipe.json 的資料夾，依代號排序；錯誤路徑加上「代號/」前綴。 @param input 專案相對路徑 → 文字（只需 .studio/recipes/ 底下的檔案）與規範。 @returns 可用範本與錯誤。 */
export function loadAllRecipes({ files, conventions }: { files: ReadonlyMap<string, string>; conventions: Conventions }): { recipes: LoadedRecipe[]; errors: ConfigError[] } {
  /** 範本代號 → 範本資料夾內容（相對路徑 → 文字）。 */
  const groups = new Map<string, Map<string, string>>();
  for (const [path, text] of files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const [id, ...rest] = path.slice(recipesDirectory.length).split('/');
    if (!id || !rest.length) continue;
    const group = groups.get(id) ?? new Map<string, string>();
    group.set(rest.join('/'), text);
    groups.set(id, group);
  }
  const recipes: LoadedRecipe[] = [];
  const errors: ConfigError[] = [];
  for (const id of [...groups.keys()].sort()) {
    const group = groups.get(id) as Map<string, string>;
    if (!group.has('recipe.json')) continue;
    const loaded = loadRecipe({ id, files: group, conventions });
    if (loaded.value) recipes.push(loaded.value);
    else errors.push(...loaded.errors.map(error => ({ path: `${id}/${error.path}`, message: error.message })));
  }
  return { recipes, errors };
}

/** 解析範本參數旗標、套用預設值並驗證，所有錯誤一次列出。 @param input 範本、旗標、名稱寫法與專案變數。 @returns 參數值。 */
export function parseRecipeArgs({ recipe, args, names, project }: {
  recipe: Recipe; args: readonly string[]; names: NameVariants; project: Readonly<Record<string, string>>;
}): ParseResult<ParamValues> {
  const errors: ConfigError[] = [];
  const values: ParamValues = {};
  const has = (key: string) => Object.hasOwn(recipe.params, key);
  const rest = [...args];
  while (rest.length) {
    const arg = rest.shift() as string;
    if (!arg.startsWith('--')) {
      errors.push({ path: arg, message: '多餘的參數；範本參數須以 --名稱 指定' });
      continue;
    }
    const flag = arg.slice(2);
    const negated = flag.startsWith('no-') ? camelFromKebab(flag.slice(3)) : '';
    const isNegated = negated !== '' && has(negated) && recipe.params[negated].type === 'boolean';
    const key = isNegated ? negated : camelFromKebab(flag);
    if (!has(key)) {
      errors.push({ path: arg, message: `範本 ${recipe.id} 沒有這個參數` });
      /** 未知參數後面的值一併略過，避免同一個錯誤再被回報成「多餘的參數」。 */
      if (rest[0] !== undefined && !rest[0].startsWith('--')) rest.shift();
      continue;
    }
    if (Object.hasOwn(values, key)) {
      errors.push({ path: arg, message: '參數重複指定' });
      continue;
    }
    const param = recipe.params[key];
    if (param.type === 'boolean') {
      values[key] = !isNegated;
      continue;
    }
    const value = rest[0];
    if (value === undefined || value.startsWith('--')) {
      errors.push({ path: arg, message: '缺少參數值' });
      continue;
    }
    rest.shift();
    values[key] = value;
  }
  for (const [key, param] of Object.entries(recipe.params)) {
    const flag = `--${kebabFromCamel(key)}`;
    if (!Object.hasOwn(values, key)) {
      if (param.type === 'string' && param.default === undefined) {
        errors.push({ path: flag, message: '必填參數' });
        continue;
      }
      values[key] = param.type === 'string' ? renderTemplate({ text: param.default as string, values: { name: names, params: {}, project } }) : param.default;
    }
    const value = String(values[key]);
    if (param.type === 'string') {
      if (value.length === 0 || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) errors.push({ path: flag, message: '須為 1–200 字且不含換行或控制字元' });
      else if (param.pattern !== undefined && !new RegExp(param.pattern).test(value)) errors.push({ path: flag, message: `值 ${value} 不符合格式 ${param.pattern}` });
    } else if (param.type === 'enum' && !param.values.includes(value)) {
      errors.push({ path: flag, message: `須為 ${param.values.join('、')} 其中之一` });
    }
  }
  return errors.length ? { value: null, errors } : { value: values, errors: [] };
}

/** 判斷渲染後的路徑是否可以寫入：專案內、POSIX 相對路徑、沒有空段落或 . ..、不在 .studio/ 或 .git/（不分大小寫，因為 macOS／Windows 預設的檔案系統不分大小寫）。 @param path 渲染後的路徑。 @returns 是否安全。 */
export function isSafeTarget(path: string): boolean {
  const segments = path.split('/');
  return !path.startsWith('/') && !/^[A-Za-z]:/.test(path) && !path.includes('\\') && !/[\u0000-\u001f]/.test(path)
    && segments.every(segment => segment !== '' && segment !== '.' && segment !== '..') && !['.studio', '.git'].includes(segments[0].toLowerCase());
}

/** 依範本與參數計算變更清單；不寫入任何檔案。 @param input 範本、名稱、參數、專案變數，以及查詢檔案是否存在與讀取文字的函式。 @returns 變更清單或範本錯誤。 */
export function planRecipe({ loaded, names, params, project, exists, readText }: {
  loaded: LoadedRecipe; names: NameVariants; params: ParamValues; project: Readonly<Record<string, string>>;
  exists: (path: string) => boolean; readText: (path: string) => string | null;
}): ParseResult<RecipePlan> {
  const { recipe, templates } = loaded;
  const render = (text: string) => renderTemplate({ text, values: { name: names, params, project } });
  const errors: ConfigError[] = [];
  const plan: RecipePlan = { create: [], inserts: [], skipped: [], manual: [], conflicts: [], edits: [], next: recipe.next.map(render) };
  const targets = new Set<string>();
  recipe.files.forEach((file, index) => {
    if (!evaluateWhen({ when: file.when, params })) return;
    const path = render(file.target);
    if (!isSafeTarget(path)) {
      errors.push({ path: `recipe.json:files[${index}].target`, message: `產生的路徑 ${path} 不在專案內或位於 .studio/、.git/` });
      return;
    }
    /** 目標以小寫比對，避免只差大小寫的路徑在不分大小寫的檔案系統上互相覆蓋。 */
    const key = path.toLowerCase();
    if (targets.has(key)) {
      errors.push({ path: `recipe.json:files[${index}].target`, message: `產生的路徑 ${path} 與其他檔案重複` });
      return;
    }
    targets.add(key);
    if (exists(path)) plan.conflicts.push(path);
    /** 新增的檔案一律使用 LF，範本若以 CRLF 儲存也不會把 \r 帶進產出。 */
    else plan.create.push({ path, text: render((templates.get(file.template) as string).replace(/\r\n/g, '\n')) });
  });
  /** 同一檔案的多段插入依序套用在同一份內容上；以小寫路徑為鍵，只差大小寫的目標在不分大小寫的檔案系統上是同一個檔案，沿用第一次出現的寫法。 */
  const contents = new Map<string, { path: string; before: string; after: string }>();
  recipe.inserts.forEach((insert, index) => {
    if (!evaluateWhen({ when: insert.when, params })) return;
    const path = render(insert.target);
    if (!isSafeTarget(path)) {
      errors.push({ path: `recipe.json:inserts[${index}].target`, message: `插入的目標 ${path} 不在專案內或位於 .studio/、.git/` });
      return;
    }
    const text = render(insert.text.replace(/\r\n/g, '\n'));
    let content = contents.get(path.toLowerCase());
    if (!content) {
      const original = readText(path);
      if (original === null) {
        plan.manual.push({ path, marker: insert.marker, text, reason: '找不到目標檔案' });
        return;
      }
      content = { path, before: original, after: original };
      contents.set(path.toLowerCase(), content);
    }
    const result = planInsert({ text: content.after, marker: insert.marker, insert: text });
    if (result.status === 'inserted') {
      content.after = result.text;
      plan.inserts.push({ path: content.path, marker: insert.marker, text });
    } else if (result.status === 'exists') {
      plan.skipped.push({ path: content.path, marker: insert.marker, reason: '內容已存在' });
    } else {
      plan.manual.push({ path: content.path, marker: insert.marker, text, reason: result.reason });
    }
  });
  for (const { path, before, after } of contents.values()) if (after !== before) plan.edits.push({ path, before, after });
  return errors.length ? { value: null, errors } : { value: plan, errors: [] };
}
