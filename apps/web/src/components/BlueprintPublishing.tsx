/** @file 管理已發布的藍圖，只有確認預覽的檔案清單後才保存新版本；發布後提示有幾個專案可以升級，並列出該範本落後的專案。 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import useSWR from 'swr';
import { api, type BlueprintCheck, type BlueprintVersion, type OutdatedProject, type UpgradeResult } from './api';
import { sessionPath } from './routes';
import { outdatedForTemplate, previewKey, publishNotice } from './updateHints';
import { describeSummary, summarizePreview } from './upgradeView';

/** 試建檢查狀態的顯示文字。 */
const checkLabels: Record<BlueprintCheck['status'], string> = { passed: '通過', failed: '失敗', unavailable: '未執行（執行環境沒有所需程式）', skipped: '未執行' };

/** 以秒顯示花費時間。 @param ms 毫秒。 @returns 例如「12 秒」。 */
function seconds(ms: number): string {
  return `${Math.max(1, Math.round(ms / 1000))} 秒`;
}

/** 在既有範本設定畫面發布不可變的架構版本。 */
export default function BlueprintPublishing({ templateId }: { /** 已儲存的範本識別碼。 */ templateId: string }) {
  const path = `/templates/${templateId}/blueprints`;
  const { data: versions, error: loadError, mutate } = useSWR<BlueprintVersion[]>(path, api);
  const { data: updates, mutate: refreshUpdates } = useSWR<{ outdated: OutdatedProject[] }>('/blueprint-updates', api);
  /** 此範本建立、藍圖版本落後而可升級的專案。 */
  const outdated = outdatedForTemplate({ outdated: updates?.outdated, templateId });
  /** 剛發布完成的提示，說明有幾個專案可以升級；開始新的預覽時清除。 */
  const [notice, setNotice] = useState('');
  /** 尚待確認的來源快照及檔案。 */
  const [draft, setDraft] = useState<BlueprintVersion | null>(null);
  /** 操作錯誤會保留在同一個區塊供修正。 */
  const [error, setError] = useState('');
  /** 預覽或發布時避免重複操作。 */
  const [busy, setBusy] = useState(false);
  /** 正在試建（預覽或發布）時的說明；試建會安裝套件並建置、測試，需要數分鐘。 */
  const [running, setRunning] = useState('');
  /** 批次預覽的結果：每個落後專案與目標版本一筆（鍵見 previewKey），成功為摘要文字，失敗為錯誤訊息；只預覽，不寫入任何專案。 */
  const [batch, setBatch] = useState<Record<string, { text: string; failed: boolean }>>({});
  /** 批次預覽進行中的進度，例如 2 / 5；未進行時為空字串。 */
  const [progress, setProgress] = useState('');

  /** 依序預覽每個落後專案的升級（一次一個，避免同時佔用 runner）；只預覽，不寫入，也不加鎖。 */
  async function previewAll() {
    setBatch({});
    setBusy(true);
    try {
      let done = 0;
      for (const item of outdated) {
        setProgress(`${done + 1} / ${outdated.length}`);
        try {
          const result = await api<UpgradeResult>(`/sessions/${item.sessionId}/blueprint/upgrade`, { method: 'POST', body: JSON.stringify({ version: item.latest }) });
          setBatch(current => ({ ...current, [previewKey(item)]: { text: describeSummary(summarizePreview(result)), failed: result.report.errors.length > 0 } }));
        } catch (error) {
          setBatch(current => ({ ...current, [previewKey(item)]: { text: error instanceof Error ? error.message : '無法預覽', failed: true } }));
        }
        done += 1;
      }
    } finally { setProgress(''); setBusy(false); }
  }

  /** 取得來源清單，或保存使用者已確認的版本。 */
  async function submit(publish: boolean) {
    setError('');
    setNotice('');
    setBusy(true);
    setRunning(publish ? '發布中：再次試建確認，通常數秒；若預覽已過期會重新完整試建。' : '試建中：在沙盒內安裝套件並執行建置、測試與型別檢查，可能需要數分鐘，請勿關閉頁面。');
    try {
      if (publish && draft) {
        await api(path, { method: 'POST', body: JSON.stringify({ digest: draft.digest }) });
        setDraft(null);
        await mutate();
        const refreshed = await refreshUpdates();
        setNotice(publishNotice({ version: draft.version, count: outdatedForTemplate({ outdated: refreshed?.outdated, templateId }).length }));
      } else {
        setDraft(null);
        setDraft(await api<BlueprintVersion>(path + '/draft'));
      }
    } catch (error) { setError(error instanceof Error ? error.message : '無法處理藍圖'); }
    finally { setBusy(false); setRunning(''); }
  }

  return <fieldset className="capability-group">
    <legend>架構藍圖</legend>
    <p className="form-hint">從已儲存的範本資料夾讀取 <code>architecture.blueprint.json</code>。每個版本發布後可重複使用。發布前會在暫存環境試建：先檢查規範，再於沙盒內安裝套件並執行藍圖宣告的建置、測試與型別檢查，任一項失敗都不能發布。</p>
    {versions?.length ? <p>已發布版本 {versions.map(version => version.version).join('、')}</p> : null}
    {loadError && <p role="alert">{loadError.message}</p>}
    {notice && <p role="status">{notice}</p>}
    {outdated.length > 0 && <div><p>可升級的專案（{outdated.length}）</p>
      <ul aria-label="可升級的專案">{outdated.map(item => <li key={item.sessionId}><Link to={sessionPath(item.sessionId)}>{item.title}</Link>　{item.current} → {item.latest}
        {batch[previewKey(item)] && <div className={batch[previewKey(item)].failed ? 'form-error form-error-multiline' : 'form-hint'} role={batch[previewKey(item)].failed ? 'alert' : 'status'}>{batch[previewKey(item)].text}</div>}</li>)}</ul>
      <button type="button" className="text-button" disabled={busy} onClick={() => void previewAll()}>{progress ? `預覽中 ${progress}…` : '預覽全部'}</button>
      <p className="form-hint">預覽只列出各專案升級會變更的內容，不會寫入任何專案；要升級請開啟各專案的「架構藍圖」確認。</p></div>}
    <button type="button" className="text-button" disabled={busy} onClick={() => void submit(false)}>預覽待發布藍圖</button>
    {running && <p className="form-hint" role="status">{running}</p>}
    {draft && <div>
      <p>版本 {draft.version}，{draft.files.length} 個骨架檔案，{draft.recipes?.length ?? 0} 個功能範本</p>
      <details open><summary>骨架檔案</summary><ul>{draft.files.map(file => <li key={file}><code>{file}</code></li>)}</ul></details>
      {Object.entries(draft.modules).map(([id, module]) => <details key={id}>
        <summary>{id} v{module.version}（{module.files.length} 個檔案）</summary>
        <ul>{module.files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
      </details>)}
      {!!draft.recipes?.length && <details open><summary>功能範本（{draft.recipes.length} 個）</summary>
        <ul>{draft.recipes.map(recipe => <li key={recipe.id}><code>{recipe.id}</code> {recipe.name}：{recipe.description}</li>)}</ul>
      </details>}
      {!!draft.checks?.length && <details open><summary>試建檢查（{draft.checks.filter(check => check.status === 'passed').length} / {draft.checks.length} 通過）</summary>
        <ul aria-label="試建檢查">{draft.checks.map(check => <li key={check.id}>{check.name}：{checkLabels[check.status]}{check.status === 'passed' ? `（${seconds(check.durationMs)}）` : ''}
          {check.detail && check.status !== 'passed' && <div className="form-hint">{check.detail}</div>}</li>)}</ul>
        {draft.checks.some(check => check.status === 'unavailable') && <p className="form-hint" role="status">有檢查因執行環境缺少程式而未執行，發布前請確認這些項目已在其他環境驗證。</p>}
      </details>}
      <button type="button" className="primary-button" disabled={busy || versions?.some(version => version.version === draft.version)} onClick={() => void submit(true)}>確認發布 {draft.version}</button>
    </div>}
    {error && <p className="form-error form-error-multiline" role="alert">{error}</p>}
  </fieldset>;
}
