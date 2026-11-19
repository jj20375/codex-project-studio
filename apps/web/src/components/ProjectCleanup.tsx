/** @file 顯示指定專案的清理清單，只有擁有者確認後才刪除工作區副本。 */
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from './api';

interface Inventory {
  /** project 直接子項及其容量與項目數。 */ entries: Array<{ name: string; bytes: number; count: number }>;
  /** 一般檔案總大小。 */ bytes: number;
  /** 所有檔案、目錄及連結數量。 */ count: number;
  /** 用來驗證確認後內容未變更。 */ fingerprint: string;
}
/** 以容易閱讀的單位顯示容量。 */
function size(bytes: number) { return bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`; }
/** 顯示清單與確認結果。 */
export default function ProjectCleanup({ sessionId, close, onCleaned }: { /** 要清理的聊天。 */ sessionId: string; /** 關閉視窗。 */ close: () => void; /** 立即更新清理入口。 */ onCleaned: () => void }) {
  /** 等待確認的盤點。 */ const [inventory, setInventory] = useState<Inventory | null>(null);
  /** 操作錯誤。 */ const [error, setError] = useState('');
  /** 是否正在執行。 */ const [busy, setBusy] = useState(true);
  /** 是否已清理。 */ const [done, setDone] = useState(false);
  useEffect(() => {
    let live = true;
    api<Inventory>(`/sessions/${sessionId}/project-cleanup`).then(value => { if (live) setInventory(value); }).catch(reason => { if (live) setError(reason instanceof Error ? reason.message : '無法讀取清理清單'); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [sessionId]);
  /** 送出畫面所列內容的確認指紋。 */
  async function cleanup() {
    if (!inventory) return;
    setBusy(true); setError('');
    try { await api(`/sessions/${sessionId}/project-cleanup`, { method: 'POST', body: JSON.stringify({ fingerprint: inventory.fingerprint }) }); setDone(true); onCleaned(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '清理失敗'); }
    finally { setBusy(false); }
  }
  return <div className="local-folders-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="cleanup-title" className="local-folders-dialog">
    <header><h2 id="cleanup-title">清理專案工作區</h2><button className="icon-button" aria-label="關閉清理視窗" disabled={busy} onClick={close}><X size={18} /></button></header>
    {done ? <p>已清理此聊天的 project/ 工作區副本。</p> : <>
      <p>將刪除此聊天工作區的 project/，包含未匯出的 .env、node_modules、版本紀錄及建置產物。聊天紀錄與已匯出到電腦的專案不受影響。請先確認匯出內容完整。</p>
      {busy && !inventory && <p>正在計算清單與容量…</p>}
      {inventory && <><p>共 {inventory.count} 個項目，檔案大小 {size(inventory.bytes)}；實際釋放的磁碟空間可能不同。</p><ul>{inventory.entries.map(entry => <li key={entry.name}><code>{entry.name}</code>：{entry.count} 個項目，{size(entry.bytes)}</li>)}</ul><button className="primary-button" disabled={busy} onClick={() => void cleanup()}>{busy ? '清理中…' : '確認刪除以上專案副本'}</button></>}
      {error && <p role="alert" className="form-error">{error}。若內容已變更，請關閉視窗後重新檢視。</p>}
    </>}
  </section></div>;
}
