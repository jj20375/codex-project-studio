/** @file 專案範本管理：選擇主機資料夾、設定排除樣式與各項能力的必要／預設／選配；範本根目錄必須有 AGENTS.md。 */
import { useState } from 'react';
import useSWR from 'swr';
import { FolderOpen, LayoutTemplate, Plus, Save, Trash2 } from 'lucide-react';
import { api, type Capability, type Template } from './api';
import BlueprintPublishing from './BlueprintPublishing';
import { groupNames, levelNames, statusNames } from './capabilitySelection';

export default function TemplatesPanel({ report }: { /** 顯示 API 錯誤。 */ report: (message: string) => void }) {
  const { data: templates = [], mutate } = useSWR<Template[]>('/templates', api);
  const { data: catalog } = useSWR<{ version: string; items: Capability[] }>('/capabilities', api);
  /** 此範本對能力目錄的覆寫；沒有列出的能力沿用目錄設定。 */
  const [levels, setLevels] = useState<Record<string, Capability['level']>>({});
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
  function edit(template: Template | null) { setEditing(template); setName(template?.name ?? ''); setDescription(template?.description ?? ''); setPath(template?.root ?? ''); setExcludes(template?.excludes.join('\n') ?? ''); setLevels(template?.capabilities ?? {}); }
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
      const body = JSON.stringify({ name, description, path, excludes: excludes.split('\n').map(line => line.trim()).filter(Boolean), capabilities: Object.fromEntries(Object.entries(levels).filter(([id, level]) => catalog?.items.find(item => item.id === id)?.level !== level)) });
      const saved = await api<Template>(editing ? `/templates/${editing.id}` : '/templates', { method: editing ? 'PATCH' : 'POST', body });
      await mutate(); edit(saved);
    } catch (error) { report(error instanceof Error ? error.message : '儲存範本失敗'); }
    finally { setBusy(false); }
  }
  /** 刪除目前編輯的範本；先請使用者確認影響範圍，伺服器仍會拒絕有藍圖專案的範本。 */
  async function remove() {
    if (!editing) return;
    const confirmed = window.confirm(`刪除範本「${editing.name}」？\n\n・用這個範本建立的舊式範本聊天會保留，但改成一般聊天，不再連接範本資料夾。\n・已發布的藍圖版本會一併刪除。\n・範本資料夾本身不會被刪除。\n\n此動作無法復原。`);
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await api<{ detached: number }>(`/templates/${editing.id}`, { method: 'DELETE' });
      await mutate(); edit(null);
      if (result.detached) window.alert(`已刪除範本，${result.detached} 個聊天改為一般聊天。`);
    } catch (error) { report(error instanceof Error ? error.message : '刪除範本失敗'); }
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
        {catalog && <fieldset className="capability-group"><legend>可勾選的能力{editing ? `（設定第 ${editing.version} 版）` : ''}</legend><p className="form-hint">決定從這個範本建立專案時，每項能力是必要、預先勾選、可選或不提供。共同必要規範不能調整；變更後會產生新的設定版本，已建立的聊天不受影響。</p>{groupNames.map(group => catalog.items.filter(item => item.group === group.id).map(item => <label key={item.id} className="capability-level"><span><strong>{item.name}</strong><em className={'capability-status ' + item.status}>{statusNames[item.status]}</em><small>{item.summary}</small></span>{item.level === 'required' ? <em className="capability-note">必要</em> : <select aria-label={`${item.name}的設定`} value={levels[item.id] ?? item.level} onChange={event => setLevels({ ...levels, [item.id]: event.target.value as Capability['level'] })}>{(['required', 'default', 'optional', 'off'] as const).map(level => <option key={level} value={level}>{levelNames[level]}</option>)}</select>}</label>))}</fieldset>}
        {editing && <BlueprintPublishing key={editing.id} templateId={editing.id} />}
        <div className="form-actions"><button disabled={busy} className="primary-button"><Save size={16} />{busy ? '處理中…' : '儲存範本'}</button>{editing && <button type="button" disabled={busy} className="text-button danger" onClick={() => void remove()}><Trash2 size={15} />刪除範本</button>}</div>
      </form></div>
  </>;
}
