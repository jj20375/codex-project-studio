/** @file 檢查鎖定的專案規範、預覽並產生功能，及查看架構版本差異。 */
import { useState } from 'react';
import useSWR from 'swr';
import { X } from 'lucide-react';
import { api, type BlueprintPlan, type BlueprintVersion } from './api';

interface Audit {
  /** 產生報告時的工作區時間。 */ checkedAt: string;
  /** 每種規則實際檢查的檔案數。 */ totals: Record<string, number>;
  /** 各規則未經豁免的問題數。 */ failed: Record<string, number>;
  /** 具體問題及核准的例外。 */
  findings: Array<{ rule: string; path: string; line?: number; message: string; exception?: { reason: string; approvedBy: string } }>;
  /** 完整問題數，畫面顯示最多 300 筆。 */ findingsCount: number;
  /** 超過大小或無法讀取的檔案。 */ skipped: string[];
  /** 無法檢查的檔案總數。 */ skippedCount: number;
  /** 仍需要確認的驗收項目。 */ manual: string[];
}

interface Comparison {
  /** 與鎖定版本相比，套版檔案的新增、修改與移除。 */
  changes: Array<{ path: string; kind: 'added' | 'changed' | 'removed'; locallyChanged: boolean }>;
  /** 新版是否調整驗收規則。 */ rulesChanged: boolean;
  /** 在目標版本移除的能力。 */ removedCapabilities: string[];
  /** 目標版本連帶新增的能力。 */ addedCapabilities: string[];
  /** 目標版本的模組及其版本。 */ modules: BlueprintPlan['modules'];
}

const rules: Record<string, string> = { structure: '必要檔案', naming: '命名', comments: '註解', style: '程式風格', boundaries: '分層依賴', duplication: '重複 UI' };
const changes = { added: '新增', changed: '修改', removed: '移除' };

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
  const { data: generators, error: generatorsError } = useSWR<Array<{ id: string; label: string }>>(base + '/generators', api);
  /** 最新一次執行的驗收報告。 */ const [audit, setAudit] = useState<Audit | null>(null);
  /** 工程師選擇的功能種類。 */ const [choice, setChoice] = useState('');
  /** 功能代號，用於展開檔案與程式名稱。 */ const [name, setName] = useState('');
  /** 必須再次確認的功能清單。 */ const [plan, setPlan] = useState<BlueprintPlan | null>(null);
  /** 作為比較目標的藍圖版本。 */ const [target, setTarget] = useState('');
  /** 工作區與目標版本比較結果。 */ const [comparison, setComparison] = useState<Comparison | null>(null);
  /** 處理請求期間停用所有動作。 */ const [busy, setBusy] = useState(false);
  /** 顯示請求失敗原因。 */ const [error, setError] = useState('');
  /** 顯示功能骨架成功建立的結果。 */ const [message, setMessage] = useState('');
  const generator = choice || generators?.[0]?.id || '';
  const available = versions?.filter(row => row.version !== version) ?? [];

  /** 依選擇執行查詢或確認新增檔案。 */
  async function run(action: 'audit' | 'preview' | 'create' | 'compare') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (action === 'audit') {
        setAudit(null);
        setAudit(await api<Audit>(base + '/audit'));
      } else if (action === 'compare') {
        setComparison(null);
        setComparison(await api<Comparison>(base + '/compare?version=' + encodeURIComponent(target)));
      } else {
        const result = await api<BlueprintPlan>(base + '/features', {
          method: 'POST', body: JSON.stringify({ generator, name, ...(action === 'create' ? { digest: plan?.digest } : {}) }),
        });
        if (action === 'preview') setPlan(result);
        else { setPlan(null); setAudit(null); setComparison(null); setMessage(`已新增 ${result.files.length} 個功能檔案。`); onFilesChanged(); }
      }
    } catch (error) { setError(error instanceof Error ? error.message : '無法完成操作'); }
    finally { setBusy(false); }
  }

  return <div className="local-folders-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="blueprint-title" className="local-folders-dialog blueprint-panel">
    <header><h2 id="blueprint-title">架構藍圖 {version}</h2>
      <button type="button" className="icon-button" aria-label="關閉架構藍圖" disabled={busy} onClick={close}><X size={18} /></button>
    </header>
    {(error || versionsError || generatorsError) && <p role="alert" className="form-error">{error || versionsError?.message || generatorsError?.message}</p>}
    {message && <p role="status">{message}</p>}
    <fieldset className="capability-group"><legend>架構驗收</legend>
      <button type="button" className="text-button" disabled={busy} onClick={() => void run('audit')}>檢查目前專案</button>
      {audit && <div>
        <p>檢查時間 {new Date(audit.checkedAt).toLocaleString('zh-TW')}，共 {audit.findingsCount} 項發現</p>
        <ul>{Object.entries(audit.totals).map(([rule, count]) => <li key={rule}>{rules[rule]}，{audit.failed[rule] ? `未通過（${audit.failed[rule]} 項）` : audit.skippedCount ? '部分檔案無法檢查' : count ? `通過（${count} 項）` : '尚無適用項目'}</li>)}</ul>
        {audit.findings.length > 0 && <ul>{audit.findings.map((entry, index) => <li key={index}>
          <code>{entry.path}{entry.line ? `:${entry.line}` : ''}</code> {entry.message}
          {entry.exception && <>（核准例外，{entry.exception.approvedBy}，{entry.exception.reason}）</>}
        </li>)}</ul>}
        {audit.findingsCount > audit.findings.length && <p>顯示前 {audit.findings.length} 項</p>}
        {audit.skippedCount > 0 && <p>無法讀取 {audit.skippedCount} 個檔案，{audit.skipped.join('、')}</p>}
        <p>尚未執行或須人工確認</p><ul>{audit.manual.map(item => <li key={item}>{item}</li>)}</ul>
      </div>}
    </fieldset>
    {!!generators?.length && <fieldset className="capability-group"><legend>新增功能骨架</legend>
      <label>功能種類<select value={generator} disabled={busy} onChange={event => { setChoice(event.target.value); setPlan(null); }}>
        {generators.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <label>功能代號<input value={name} maxLength={64} placeholder="customer-management" disabled={busy} onChange={event => { setName(event.target.value); setPlan(null); }} /></label>
      <button type="button" className="text-button" disabled={busy || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)} onClick={() => void run('preview')}>預覽檔案</button>
      {plan && <><ul>{plan.files.map(path => <li key={path}><code>{path}</code></li>)}</ul>
        <button type="button" className="primary-button" disabled={busy} onClick={() => void run('create')}>確認新增功能檔案</button></>}
    </fieldset>}
    {!!available.length && <fieldset className="capability-group"><legend>比較藍圖版本</legend>
      <label>目標版本<select value={target} disabled={busy} onChange={event => { setTarget(event.target.value); setComparison(null); }}>
        <option value="">選擇版本</option>
        {available.map(item => <option key={item.version} value={item.version}>{item.version}</option>)}
      </select></label>
      <button type="button" className="text-button" disabled={busy || !target} onClick={() => void run('compare')}>查看版本差異</button>
      {comparison && <>
        <p>{comparison.rulesChanged ? '目標版本調整了驗收規則。' : '兩版使用相同的驗收規則。'}</p>
        {comparison.addedCapabilities.length > 0 && <p>新增能力 {comparison.addedCapabilities.join('、')}</p>}
        {comparison.removedCapabilities.length > 0 && <p>移除能力 {comparison.removedCapabilities.join('、')}</p>}
        {comparison.modules.length > 0 && <p>目標版本模組 {comparison.modules.map(module => `${module.id} v${module.version}`).join('、')}</p>}
        {comparison.changes.length ? <ul>{comparison.changes.map(change => <li key={change.path}>{changes[change.kind]} <code>{change.path}</code>{change.locallyChanged && '（工作區已修改，需人工合併）'}</li>)}</ul> : <p>這兩版的套版檔案相同。</p>}
        <p>以目標版本建立新專案後，可依此清單合併既有業務程式。</p>
      </>}
    </fieldset>}
  </section></div>;
}
