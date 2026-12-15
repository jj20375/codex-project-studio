/** @file 執行專案的 studio 規範驗收、依專案功能範本預覽並產生功能、查看架構版本差異，並升級到藍圖新版；寫入檔案前一定先給使用者確認清單。 */
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { X } from 'lucide-react';
import { api, type BlueprintPlan, type BlueprintVersion, type CheckReport, type ConfigIssue, type FeatureResult, type NewReport, type RecipeEntry, type RuleId, type UpgradeResult } from './api';
import { canConfirmUpgrade, describeRuleChanges, fileKindLabels, groupFileChanges, manualSyncTargets, upgradeTargets } from './upgradeView';
import { buildParams, countFindings, currentFields, hasPlaceholderDefault, isFeatureNameValid, missingParams, resolveRecipe, ruleSkipped, visibleRules, type FieldValues } from './recipeForm';

interface Comparison {
  /** 與鎖定版本相比，套版檔案的新增、修改與移除。 */
  changes: Array<{ path: string; kind: 'added' | 'changed' | 'removed'; locallyChanged: boolean }>;
  /** 新版是否調整專案規範或功能範本。 */ rulesChanged: boolean;
  /** 在目標版本移除的能力。 */ removedCapabilities: string[];
  /** 目標版本連帶新增的能力。 */ addedCapabilities: string[];
  /** 目標版本的模組及其版本。 */ modules: BlueprintPlan['modules'];
}

/** 規則的中文名稱，順序即畫面顯示順序；與 studio 報告的 ruleLabels 一致。 */
const ruleLabels: Record<RuleId, string> = {
  lock: '規範鎖定', sync: 'AI 規則同步', required: '必要項目', naming: '命名', headers: '檔頭',
  content: '禁止寫法', boundaries: '依賴邊界', fixed: '固定檔', 'tsx-duplicate-ui': '重複 UI', 'vue-duplicate-ui': '重複 UI（Vue）',
  'block-comments': '區塊註解', ddl: '資料庫結構', 'file-length': '檔案行數', deploy: '部署',
};
/** studio 不會自動檢查、一定要由人確認的驗收項目，每次驗收都顯示。 */
const manualChecks = [
  '註解是否清楚解釋用途、限制與原因',
  '匯出宣告與介面欄位的 JSDoc、多參數函式是否使用具名物件（studio 不自動檢查）',
  '專案型別檢查、建置與測試',
  '部署啟動與業務情境驗收',
];
/** 畫面最多列出的問題筆數，與 studio 報告的上限一致。 */
const maxFindings = 300;
const changes = { added: '新增', changed: '修改', removed: '移除' };

/** 顯示規範檢查的總結與各規則結果，驗收與套用功能後共用。 */
function CheckSummary({ report }: { /** 要顯示的檢查報告。 */ report: CheckReport }) {
  const { failed, excepted, warnings } = countFindings(report.findings);
  const shown = report.findings.slice(0, maxFindings);
  return <div>
    <p role="status">{report.ok ? '規範檢查通過' : report.configErrors.length ? '規範設定有錯誤，未執行檢查' : '規範檢查未通過'}，
      檢查 {report.summary.files} 個檔案，{report.summary.failed} 項未通過、{report.summary.excepted} 項已核准例外{report.summary.warnings ? `、${report.summary.warnings} 項警告（不影響結果）` : ''}</p>
    {report.configErrors.length > 0 && <ul aria-label="規範設定錯誤">{report.configErrors.map(error => <li key={error.path + error.message}><code>{error.path}</code> {error.message}</li>)}</ul>}
    {!report.configErrors.length && <ul aria-label="各規則檢查結果">{visibleRules({ rules: Object.keys(ruleLabels) as RuleId[], inactiveRules: report.inactiveRules ?? [] }).map(rule =>
      <li key={rule}>{ruleLabels[rule]}，{failed[rule] ? `未通過（${failed[rule]} 項）` : ruleSkipped({ rule, skippedRules: report.skippedRules ?? [] }) ? '未執行（見補充說明）' : warnings[rule] ? `通過，有 ${warnings[rule]} 項警告` : '通過'}</li>)}
    </ul>}
    {excepted > 0 && <p>已核准的例外 {excepted} 項，不計入未通過。</p>}
    {shown.length > 0 && <ul aria-label="問題清單">{shown.map((entry, index) => <li key={index}>
      <code>{entry.path}{entry.line ? `:${entry.line}` : ''}</code> {ruleLabels[entry.rule] ?? entry.rule}{entry.severity === 'warning' && !entry.exception ? '（警告）' : ''}：{entry.message}
      {entry.exception && <>（核准例外，{entry.exception.approvedBy}，{entry.exception.reason}）</>}
    </li>)}</ul>}
    {report.findings.length > shown.length && <p>顯示前 {shown.length} 項，共 {report.findings.length} 項</p>}
    {report.staleExceptions.length > 0 && <p>已無對應問題的例外 {report.staleExceptions.map(entry => `${entry.path}（${ruleLabels[entry.rule] ?? entry.rule}）`).join('、')}，請從規範的例外清單移除。</p>}
    {report.skipped.length > 0 && <p>無法檢查 {report.skipped.length} 個檔案，{report.skipped.map(entry => `${entry.path}（${entry.reason}）`).join('、')}</p>}
    {report.notes.length > 0 && <ul aria-label="補充說明">{report.notes.map(note => <li key={note}>{note}</li>)}</ul>}
  </div>;
}

/** 顯示功能骨架的預覽或已套用結果：新增、修改、需手動處理的項目，以及衝突與錯誤。 */
function FeatureReport({ report }: { /** 預覽或套用報告。 */ report: NewReport }) {
  return <div>
    {report.create.length > 0 && <><p>新增檔案</p><ul aria-label="新增檔案">{report.create.map(path => <li key={path}><code>{path}</code></li>)}</ul></>}
    {report.modify.length > 0 && <><p>修改既有檔案</p><ul aria-label="修改既有檔案">{report.modify.map(item => <li key={item.path + item.marker}>
      <code>{item.path}</code>（{item.marker}）<details><summary>插入內容</summary><pre className="blueprint-code">{item.text}</pre></details>
    </li>)}</ul></>}
    {report.skipped.length > 0 && <><p>內容已存在，略過</p><ul aria-label="略過的插入">{report.skipped.map(item => <li key={item.path + item.marker}><code>{item.path}</code>（{item.marker}）{item.reason}</li>)}</ul></>}
    {report.manual.length > 0 && <><p>需要手動加入</p><ul aria-label="需手動處理">{report.manual.map(item => <li key={item.path + item.marker}>
      <code>{item.path}</code>（{item.marker}）{item.reason}<details><summary>請加入的內容</summary><pre className="blueprint-code">{item.text}</pre></details>
    </li>)}</ul></>}
    {report.conflicts.length > 0 && <div role="alert" className="form-error"><p>以下檔案已存在，不會覆蓋，無法套用</p>
      <ul>{report.conflicts.map(path => <li key={path}><code>{path}</code></li>)}</ul></div>}
    {report.errors.length > 0 && <div role="alert" className="form-error form-error-multiline"><p>無法套用</p>
      <ul>{report.errors.map((error: ConfigIssue) => <li key={error.path + error.message}><code>{error.path}</code> {error.message}</li>)}</ul></div>}
    {report.next.length > 0 && <><p>後續</p><ul aria-label="後續提示">{report.next.map(note => <li key={note}>{note}</li>)}</ul></>}
  </div>;
}

/** 顯示藍圖升級的預覽或已套用結果：版本、檔案變更、規則欄位、保留的專案設定、需手動處理的同步項目與錯誤。 */
function UpgradeSummary({ result }: { /** 預覽或套用的升級結果。 */ result: UpgradeResult }) {
  const { report } = result;
  const groups = groupFileChanges(report.files);
  const manual = manualSyncTargets(report);
  const done = report.applied;
  const titles = { create: done ? '已新增的檔案' : '將新增的檔案', update: done ? '已更新的檔案' : '將更新的檔案', remove: done ? '已移除的檔案' : '將移除的檔案' } as const;
  const { exceptions, variables, ignore } = report.rules.preserved;
  return <div>
    {report.from && report.to && <p role="status">{report.from.version} → {report.to.version}，studio {report.studio.from ?? '未知'} → {report.studio.to}</p>}
    {result.addedCapabilities.length > 0 && <p>新增能力 {result.addedCapabilities.join('、')}</p>}
    {result.removedCapabilities.length > 0 && <p>移除能力 {result.removedCapabilities.join('、')}</p>}
    {(['create', 'update', 'remove'] as const).map(action => groups[action].length > 0 && <div key={action}><p>{titles[action]}</p>
      <ul aria-label={titles[action]}>{groups[action].map(file => <li key={file.path}><code>{file.path}</code>（{fileKindLabels[file.kind]}）</li>)}</ul></div>)}
    {report.files.length === 0 && !report.errors.length && <p>沒有需要變更的檔案。</p>}
    <p>{report.rules.changed.length ? `規則變更：${describeRuleChanges(report.rules.changed)}` : '規則欄位沒有變更'}</p>
    <p>{report.rules.guidelines === 'source' ? '開發準則：取自新版藍圖' : '開發準則：保留專案目前的設定'}</p>
    {(exceptions.length > 0 || variables.length > 0 || ignore.length > 0) && <div><p>保留的專案設定（請確認仍需保留）</p>
      <ul aria-label="保留的專案設定">
        {exceptions.map(item => <li key={item.rule + item.path}>例外 <code>{item.path}</code> {ruleLabels[item.rule] ?? item.rule}（核准：{item.approvedBy}）</li>)}
        {variables.length > 0 && <li>變數 {variables.join('、')}</li>}
        {ignore.length > 0 && <li>忽略路徑 {ignore.length} 筆</li>}
      </ul></div>}
    {report.rules.addedVariables.length > 0 && <p>由新版補上的變數 {report.rules.addedVariables.join('、')}</p>}
    {manual.length > 0 && <div><p>需要手動處理的 AI 規則同步項目</p>
      <ul aria-label="需手動處理的同步項目">{manual.map(item => <li key={item.path}><code>{item.path}</code> {item.reason}</li>)}</ul></div>}
    {report.ignored.length > 0 && <p>新版來源中未使用的項目 {report.ignored.map(item => `${item.path}（${item.reason}）`).join('、')}</p>}
    {report.notes.length > 0 && <ul aria-label="升級補充說明">{report.notes.map(note => <li key={note}>{note}</li>)}</ul>}
    {report.errors.length > 0 && <div role="alert" className="form-error form-error-multiline"><p>無法升級</p>
      <ul>{report.errors.map((error: ConfigIssue) => <li key={error.path + error.message}><code>{error.path}</code> {error.message}</li>)}</ul></div>}
  </div>;
}

/** 讓工程師在專案聊天操作與目前鎖定版本有關的動作。 */
export default function ProjectBlueprint({ sessionId, templateId, version, close, onFilesChanged }: {
  /** 藍圖專案所屬聊天。 */ sessionId: string;
  /** 用來查詢同一範本其他版本。 */ templateId: string;
  /** 專案鎖定版本。 */ version: string;
  /** 關閉對話框。 */ close: () => void;
  /** 功能檔案新增後重新讀取工作區。 */ onFilesChanged: () => void;
}) {
  const base = `/sessions/${sessionId}/blueprint`;
  const { data: versions, error: versionsError } = useSWR<BlueprintVersion[]>(`/templates/${templateId}/blueprints`, api);
  const { data: recipeList, error: recipesError } = useSWR<{ recipes: RecipeEntry[]; errors: ConfigIssue[] }>(base + '/recipes', api);
  /** 最新一次執行的驗收報告。 */ const [audit, setAudit] = useState<CheckReport | null>(null);
  /** 工程師選擇的功能範本代號；範本被移除時會自動改用第一個。 */ const [choice, setChoice] = useState('');
  /** 功能代號，用於展開檔案與程式名稱。 */ const [name, setName] = useState('');
  /** 最近一次編輯的範本參數；只在屬於目前範本時使用，切換範本即回到預設。 */ const [edited, setEdited] = useState<{ recipeId: string; fields: FieldValues } | null>(null);
  /** 必須再次確認的功能清單與綁定它的指紋。 */ const [plan, setPlan] = useState<FeatureResult | null>(null);
  /** 功能檔案寫入後的結果與規範檢查。 */ const [applied, setApplied] = useState<NewReport | null>(null);
  /** 作為升級目標的藍圖版本。 */ const [upgradeTarget, setUpgradeTarget] = useState('');
  /** 待確認的升級預覽與綁定它的指紋。 */ const [upgradePlan, setUpgradePlan] = useState<UpgradeResult | null>(null);
  /** 已套用的升級結果與寫入後的規範檢查。 */ const [upgraded, setUpgraded] = useState<UpgradeResult | null>(null);
  /** 作為比較目標的藍圖版本。 */ const [target, setTarget] = useState('');
  /** 工作區與目標版本比較結果。 */ const [comparison, setComparison] = useState<Comparison | null>(null);
  /** 處理請求期間停用所有動作。 */ const [busy, setBusy] = useState(false);
  /** 顯示請求失敗原因。 */ const [error, setError] = useState('');
  /** 錯誤橫幅；對話框很長時，發生錯誤要捲到可見位置，避免使用者看不到失敗。 */ const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  /** 顯示功能骨架成功建立的結果。 */ const [message, setMessage] = useState('');
  const recipe = resolveRecipe({ recipes: recipeList?.recipes, choice });
  const fields = recipe ? currentFields({ recipe, edited }) : {};
  const missing = recipe ? missingParams({ params: recipe.params, fields }) : [];
  const ready = !!recipe && isFeatureNameValid(name) && missing.length === 0;
  const available = versions?.filter(row => row.version !== version) ?? [];
  const targets = upgradeTargets({ versions, current: version });

  /** 修改任何功能欄位都讓舊預覽作廢，避免確認的內容與畫面不同。 @param input 參數名稱與新值。 */
  function changeField({ key, value }: { key: string; value: string | boolean }) {
    if (!recipe) return;
    setEdited({ recipeId: recipe.id, fields: { ...fields, [key]: value } });
    setPlan(null);
    setApplied(null);
  }

  /** 依選擇執行查詢或確認新增檔案。 */
  async function run(action: 'audit' | 'preview' | 'create' | 'compare' | 'upgrade-preview' | 'upgrade-apply') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (action === 'audit') {
        setAudit(null);
        setAudit(await api<CheckReport>(base + '/audit'));
      } else if (action === 'upgrade-preview') {
        setUpgraded(null);
        setUpgradePlan(await api<UpgradeResult>(base + '/upgrade', { method: 'POST', body: JSON.stringify({ version: upgradeTarget }) }));
      } else if (action === 'upgrade-apply') {
        const result = await api<UpgradeResult>(base + '/upgrade', { method: 'POST', body: JSON.stringify({ version: upgradeTarget, digest: upgradePlan?.digest }) });
        if (result.report.applied) {
          setUpgradePlan(null); setUpgraded(result); setUpgradeTarget(''); setAudit(null); setPlan(null); setApplied(null); setComparison(null);
          setMessage(`已升級到 ${result.report.to?.version ?? upgradeTarget}。`);
          onFilesChanged();
        } else setUpgradePlan(result);
      } else if (action === 'compare') {
        setComparison(null);
        setComparison(await api<Comparison>(base + '/compare?version=' + encodeURIComponent(target)));
      } else if (recipe) {
        setApplied(null);
        const result = await api<FeatureResult>(base + '/features', {
          method: 'POST', body: JSON.stringify({ recipe: recipe.id, name, params: buildParams({ params: recipe.params, fields }), ...(action === 'create' ? { digest: plan?.digest } : {}) }),
        });
        if (action === 'create' && result.report.applied) {
          setPlan(null); setAudit(null); setComparison(null); setApplied(result.report);
          setMessage(`已新增 ${result.report.create.length} 個檔案、插入 ${result.report.modify.length} 處。`);
          onFilesChanged();
        } else setPlan(result);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : '無法完成操作');
      // 確認時失敗（預覽過期、任務進行中等）後，舊預覽已不可靠：清掉，必須重新預覽才能再確認
      if (action === 'create') setPlan(null);
      // 套用失敗時專案可能已被寫入（例如寫入後無法更新藍圖紀錄）：重新整理檔案樹，狀態才不會與實際不同
      if (action === 'upgrade-apply') { setUpgradePlan(null); onFilesChanged(); }
    }
    finally { setBusy(false); }
  }

  return <div className="local-folders-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="blueprint-title" className="local-folders-dialog blueprint-panel">
    <header><h2 id="blueprint-title">架構藍圖 {version}</h2>
      <button type="button" className="icon-button" aria-label="關閉架構藍圖" disabled={busy} onClick={close}><X size={18} /></button>
    </header>
    {(error || versionsError || recipesError) && <p ref={errorRef} role="alert" className="form-error form-error-multiline">{error || versionsError?.message || recipesError?.message}</p>}
    {message && <p role="status">{message}</p>}
    <fieldset className="capability-group"><legend>架構驗收</legend>
      <button type="button" className="text-button" disabled={busy} onClick={() => void run('audit')}>檢查目前專案</button>
      {audit && <CheckSummary report={audit} />}
      <p>須人工確認</p><ul aria-label="須人工確認">{manualChecks.map(item => <li key={item}>{item}</li>)}</ul>
    </fieldset>
    {!!recipeList?.errors.length && <div role="alert" className="form-error"><p>部分功能範本設定有錯誤，已不列入選單</p>
      <ul>{recipeList.errors.map(item => <li key={item.path + item.message}><code>{item.path}</code> {item.message}</li>)}</ul></div>}
    {recipe && <fieldset className="capability-group"><legend>新增功能骨架</legend>
      <label>功能範本<select value={recipe.id} disabled={busy} onChange={event => { setChoice(event.target.value); setPlan(null); setApplied(null); }}>
        {recipeList?.recipes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <p className="form-hint">{recipe.description}</p>
      <label>功能代號<input value={name} maxLength={64} placeholder="customer-management" disabled={busy} onChange={event => { setName(event.target.value); setPlan(null); setApplied(null); }} /></label>
      {Object.entries(recipe.params).map(([key, param]) => {
        const hint = `${key}-hint-${recipe.id}`;
        const value = fields[key];
        return param.type === 'boolean'
          ? <label key={key} className="checkbox-field"><input type="checkbox" checked={value === true} disabled={busy} aria-describedby={hint} onChange={event => changeField({ key, value: event.target.checked })} />
            <span>{key}<span id={hint} className="form-hint">　{param.description}</span></span></label>
          : <label key={key}>{key}{param.type === 'string' && param.default === undefined && '（必填）'}
            {param.type === 'enum'
              ? <select value={String(value ?? '')} disabled={busy} aria-describedby={hint} onChange={event => changeField({ key, value: event.target.value })}>
                {param.values?.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
              : <input value={String(value ?? '')} disabled={busy} aria-describedby={hint} aria-required={param.default === undefined}
                pattern={param.pattern} title={param.pattern ? `格式 ${param.pattern}` : undefined}
                placeholder={hasPlaceholderDefault(param) ? `預設 ${param.default}` : undefined} onChange={event => changeField({ key, value: event.target.value })} />}
            <span id={hint} className="form-hint">{param.description}{hasPlaceholderDefault(param) && '（留空時依功能代號自動產生）'}{param.pattern && `；格式 ${param.pattern}`}</span></label>;
      })}
      <button type="button" className="text-button" disabled={busy || !ready} onClick={() => void run('preview')}>預覽檔案</button>
      {plan && <>
        <FeatureReport report={plan.report} />
        <button type="button" className="primary-button" disabled={busy || plan.report.conflicts.length > 0 || plan.report.errors.length > 0} onClick={() => void run('create')}>確認新增功能檔案</button>
      </>}
      {applied && <div>
        <FeatureReport report={applied} />
        {applied.check ? <CheckSummary report={applied.check} /> : <p>已寫入，請重新執行架構驗收確認結果。</p>}
      </div>}
    </fieldset>}
    {/* 升級成功後已沒有更新的版本，但結果與寫入後的檢查仍要留在畫面上，所以有 upgraded 時也要顯示這個區塊 */}
    {(targets.length > 0 || upgraded) && <fieldset className="capability-group"><legend>升級到藍圖新版</legend>
      {targets.length > 0 && <>
      <p className="form-hint">只更新 .studio 的規範、功能範本與 studio 工具，並重新產生 AI 規則文件與提交檢查；不會修改業務程式。建議先提交目前的變更。</p>
      <label>目標版本<select value={upgradeTarget} disabled={busy} onChange={event => { setUpgradeTarget(event.target.value); setUpgradePlan(null); setUpgraded(null); }}>
        <option value="">選擇版本</option>
        {targets.map(item => <option key={item} value={item}>{item}</option>)}
      </select></label>
      <button type="button" className="text-button" disabled={busy || !upgradeTarget} onClick={() => void run('upgrade-preview')}>預覽升級</button>
      {upgradePlan && <>
        <UpgradeSummary result={upgradePlan} />
        <button type="button" className="primary-button" disabled={busy || !canConfirmUpgrade(upgradePlan)} onClick={() => void run('upgrade-apply')}>確認升級</button>
      </>}
      </>}
      {upgraded && <div>
        <UpgradeSummary result={upgraded} />
        {upgraded.report.check ? <CheckSummary report={upgraded.report.check} /> : <p>已升級，請重新執行架構驗收確認結果。</p>}
      </div>}
    </fieldset>}
    {!!available.length && <fieldset className="capability-group"><legend>比較藍圖版本</legend>
      <label>目標版本<select value={target} disabled={busy} onChange={event => { setTarget(event.target.value); setComparison(null); }}>
        <option value="">選擇版本</option>
        {available.map(item => <option key={item.version} value={item.version}>{item.version}</option>)}
      </select></label>
      <button type="button" className="text-button" disabled={busy || !target} onClick={() => void run('compare')}>查看版本差異</button>
      {comparison && <>
        <p>{comparison.rulesChanged ? '目標版本調整了專案規範或功能範本。' : '兩版使用相同的專案規範與功能範本。'}</p>
        {comparison.addedCapabilities.length > 0 && <p>新增能力 {comparison.addedCapabilities.join('、')}</p>}
        {comparison.removedCapabilities.length > 0 && <p>移除能力 {comparison.removedCapabilities.join('、')}</p>}
        {comparison.modules.length > 0 && <p>目標版本模組 {comparison.modules.map(module => `${module.id} v${module.version}`).join('、')}</p>}
        {comparison.changes.length ? <ul>{comparison.changes.map(change => <li key={change.path}>{changes[change.kind]} <code>{change.path}</code>{change.locallyChanged && '（工作區已修改，需人工合併）'}</li>)}</ul> : <p>這兩版的套版檔案相同。</p>}
        <p>以目標版本建立新專案後，可依此清單合併既有業務程式。</p>
      </>}
    </fieldset>}
  </section></div>;
}
