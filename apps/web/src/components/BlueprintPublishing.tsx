/** @file 管理已發布的藍圖，只有確認預覽的檔案清單後才保存新版本。 */
import { useState } from 'react';
import useSWR from 'swr';
import { api, type BlueprintVersion } from './api';

/** 在既有範本設定畫面發布不可變的架構版本。 */
export default function BlueprintPublishing({ templateId }: { /** 已儲存的範本識別碼。 */ templateId: string }) {
  const path = `/templates/${templateId}/blueprints`;
  const { data: versions, error: loadError, mutate } = useSWR<BlueprintVersion[]>(path, api);
  /** 尚待確認的來源快照及檔案。 */
  const [draft, setDraft] = useState<BlueprintVersion | null>(null);
  /** 操作錯誤會保留在同一個區塊供修正。 */
  const [error, setError] = useState('');
  /** 預覽或發布時避免重複操作。 */
  const [busy, setBusy] = useState(false);

  /** 取得來源清單，或保存使用者已確認的版本。 */
  async function submit(publish: boolean) {
    setError('');
    setBusy(true);
    try {
      if (publish && draft) {
        await api(path, { method: 'POST', body: JSON.stringify({ digest: draft.digest }) });
        setDraft(null);
        await mutate();
      } else {
        setDraft(null);
        setDraft(await api<BlueprintVersion>(path + '/draft'));
      }
    } catch (error) { setError(error instanceof Error ? error.message : '無法處理藍圖'); }
    finally { setBusy(false); }
  }

  return <fieldset className="capability-group">
    <legend>架構藍圖</legend>
    <p className="form-hint">從已儲存的範本資料夾讀取 <code>architecture.blueprint.json</code>。每個版本發布後可重複使用。</p>
    {versions?.length ? <p>已發布版本 {versions.map(version => version.version).join('、')}</p> : null}
    {loadError && <p role="alert">{loadError.message}</p>}
    <button type="button" className="text-button" disabled={busy} onClick={() => void submit(false)}>預覽待發布藍圖</button>
    {draft && <div>
      <p>版本 {draft.version}，{draft.files.length} 個骨架檔案</p>
      <details open><summary>骨架檔案</summary><ul>{draft.files.map(file => <li key={file}><code>{file}</code></li>)}</ul></details>
      {Object.entries(draft.modules).map(([id, module]) => <details key={id}>
        <summary>{id} v{module.version}（{module.files.length} 個檔案）</summary>
        <ul>{module.files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
      </details>)}
      {draft.generators.map(generator => <details key={generator.id}>
        <summary>{generator.label}的來源檔案</summary>
        <ul>{generator.sources.map(file => <li key={file}><code>{file}</code></li>)}</ul>
      </details>)}
      {draft.exceptions.length > 0 && <details><summary>核准例外</summary>
        <ul>{draft.exceptions.map(entry => <li key={entry.rule + entry.path}>{entry.path}（{entry.rule}）{entry.reason}，核准者 {entry.approvedBy}</li>)}</ul>
      </details>}
      <button type="button" className="primary-button" disabled={busy || versions?.some(version => version.version === draft.version)} onClick={() => void submit(true)}>確認發布 {draft.version}</button>
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </fieldset>;
}
