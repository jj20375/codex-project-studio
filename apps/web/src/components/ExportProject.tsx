/** @file 將新專案匯出到主機：選擇上層資料夾並輸入新資料夾名稱，只建立全新資料夾。 */
import { useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { api } from './api';

interface Props {
  /** 目前的新專案聊天。 */ sessionId: string;
  /** 建立專案時指定的存放位置，有的話預填；仍須使用者按確認才寫入主機。 */ destination?: { parent: string; name: string };
  /** 關閉對話框。 */ close: () => void;
  /** 顯示 API 錯誤。 */ report: (message: string) => void;
}
export default function ExportProject({ sessionId, destination, close, report }: Props) {
  /** 匯出位置（上層資料夾）。 */
  const [parent, setParent] = useState(destination?.parent ?? '');
  /** 新資料夾名稱，與主機服務使用相同規則。 */
  const [name, setName] = useState(destination?.name ?? '');
  /** 等待主機視窗或匯出時停用按鈕。 */
  const [busy, setBusy] = useState(false);
  /** 匯出完成後顯示實際位置與檔案數。 */
  const [result, setResult] = useState<{ root: string; files: number } | null>(null);
  /** 由主機原生視窗選擇匯出位置。 */
  async function pick() {
    setBusy(true);
    try { setParent((await api<{ path: string }>(`/sessions/${sessionId}/export/pick`, { method: 'POST' })).path); }
    catch (error) { report(error instanceof Error ? error.message : '無法開啟資料夾選擇視窗'); }
    finally { setBusy(false); }
  }
  /** 擁有者確認後才寫入主機；資料夾已存在時伺服器會拒絕。 */
  async function submit(event: { preventDefault(): void }) {
    event.preventDefault(); setBusy(true);
    try { setResult(await api<{ root: string; files: number }>(`/sessions/${sessionId}/export`, { method: 'POST', body: JSON.stringify({ parent, name }) })); }
    catch (error) { report(error instanceof Error ? error.message : '匯出失敗'); }
    finally { setBusy(false); }
  }
  return <div className="local-folders-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="export-title" className="local-folders-dialog">
    <header><h2 id="export-title">匯出專案到主機</h2><button className="icon-button" aria-label="關閉匯出" onClick={close}><X size={18} /></button></header>
    {result ? <div role="status">
      <p>已匯出 {result.files} 個檔案到 <code>{result.root}</code>。</p>
      <p className="form-hint">匯出不含 .git，Git 提交檢查與 Claude Code 掛鉤尚未生效。請在新位置執行 <code>git init</code> 與 <code>node .studio/studio.mjs sync --yes</code>（需要 Node 24 或更新版本）來還原。</p>
    </div> : <form className="local-folder-connect" onSubmit={submit}>
      <p className="form-hint">會把工作區的 project/ 複製到「匯出位置／資料夾名稱」。資料夾必須不存在，不會覆寫任何檔案；node_modules、dist、.git 與 .env 不會匯出，匯出後需在新位置執行 git init 與 node .studio/studio.mjs sync --yes（需要 Node 24 或更新版本）還原 Git 提交檢查。</p>
      <label>匯出位置<input required value={parent} onChange={event => setParent(event.target.value)} placeholder="/Users/me/projects" /></label>
      <button type="button" className="text-button" disabled={busy} onClick={() => void pick()}><FolderOpen size={15} />選擇位置</button>
      <label>新資料夾名稱<input required pattern="[a-z0-9][a-z0-9._\-]{0,63}" value={name} onChange={event => setName(event.target.value)} placeholder="my-new-app" /></label>
      <button className="primary-button" disabled={busy}>{busy ? '匯出中…' : '確認匯出'}</button>
    </form>}
  </section></div>;
}
