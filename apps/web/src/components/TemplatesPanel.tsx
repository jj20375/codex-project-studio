/** @file 專案範本管理：選擇主機資料夾、設定排除樣式；範本根目錄必須有 AGENTS.md。 */
import { useState } from 'react';
import useSWR from 'swr';
import { FolderOpen, LayoutTemplate, Plus, Save } from 'lucide-react';
import { api, type Template } from './api';

export default function TemplatesPanel({ report }: { /** 顯示 API 錯誤。 */ report: (message: string) => void }) {
  const { data: templates = [], mutate } = useSWR<Template[]>('/templates', api);
  /** 正在編輯的範本；null 表示新增。 */
  const [editing, setEditing] = useState<Template | null>(null);
  /** 範本名稱草稿，送出成功後才寫入資料庫。 */
  const [name, setName] = useState('');
  /** 用途說明草稿。 */
  const [description, setDescription] = useState('');
  /** 主機資料夾絕對路徑。 */
  const [path, setPath] = useState('');
  /** 每行一個排除樣式，例如 apps/api/src/legacy*。 */
  const [excludes, setExcludes] = useState('');
  /** 等待主機視窗或儲存時停用按鈕。 */
  const [busy, setBusy] = useState(false);
  /** 切換範本時同步表單，空白表示新增。 */
  function edit(template: Template | null) { setEditing(template); setName(template?.name ?? ''); setDescription(template?.description ?? ''); setPath(template?.root ?? ''); setExcludes(template?.excludes.join('\n') ?? ''); }
  /** 由主機原生視窗選擇資料夾，避免手動輸入路徑錯誤。 */
  async function pick() {
    setBusy(true);
    try { setPath((await api<{ path: string }>('/templates/pick', { method: 'POST' })).path); }
    catch (error) { report(error instanceof Error ? error.message : '無法開啟資料夾選擇視窗'); }
    finally { setBusy(false); }
  }
  /** 新增或更新範本；伺服器會確認 AGENTS.md 與排除樣式。 */
  async function save(event: { preventDefault(): void }) {
    event.preventDefault(); setBusy(true);
    try {
      const body = JSON.stringify({ name, description, path, excludes: excludes.split('\n').map(line => line.trim()).filter(Boolean) });
      const saved = await api<Template>(editing ? `/templates/${editing.id}` : '/templates', { method: editing ? 'PATCH' : 'POST', body });
      await mutate(); edit(saved);
    } catch (error) { report(error instanceof Error ? error.message : '儲存範本失敗'); }
    finally { setBusy(false); }
  }
  return <>
    <p className="intro">選擇要參考的專案資料夾，之後在聊天中依該資料夾的結構、命名與 AGENTS.md 規範建立新專案。範本以唯讀方式連接；工作室本身的規範不會自動套用。</p>
    <div className="feature-layout"><div className="feature-list"><button className="new-feature" onClick={() => edit(null)}><Plus size={17} />新增範本</button>{templates.map(template => <button key={template.id} className={editing?.id === template.id ? 'selected' : ''} onClick={() => edit(template)}><LayoutTemplate size={17} /><span>{template.name}</span></button>)}</div>
      <form className="feature-form" onSubmit={save}>
        <div className="section-label">{editing ? '編輯範本' : '新增範本'}</div>
        <label>範本名稱<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="例如：全端 Astro + NestJS" /></label>
        <label>用途說明<textarea maxLength={2000} rows={3} value={description} onChange={event => setDescription(event.target.value)} /></label>
        <label>範本資料夾<input required value={path} onChange={event => setPath(event.target.value)} placeholder="/Users/me/projects/template" /></label>
        <button type="button" className="text-button" disabled={busy} onClick={() => void pick()}><FolderOpen size={15} />選擇資料夾</button>
        <label>排除樣式（每行一個）<textarea rows={5} value={excludes} onChange={event => setExcludes(event.target.value)} placeholder={'apps/api/src/legacy*\ndocs/**'} /></label>
        <p className="form-hint">node_modules、.git、dist、.astro、.runtime 與 .env 一律排除。範本根目錄必須有 AGENTS.md。</p>
        <button disabled={busy} className="primary-button"><Save size={16} />{busy ? '處理中…' : '儲存範本'}</button>
      </form></div>
  </>;
}
