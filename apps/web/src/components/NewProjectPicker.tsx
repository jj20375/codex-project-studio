/** @file 新聊天歡迎畫面的「從範本建立新專案」；選擇後立即建立聊天並唯讀連接範本。 */
import { useState } from 'react';
import useSWR from 'swr';
import { LayoutTemplate } from 'lucide-react';
import { api, type Session, type Template } from './api';

interface Props {
  /** 目前選取的模型。 */ model: string;
  /** 目前的推理強度。 */ effort: string;
  /** 建立後切換到新聊天。 */ onCreated: (session: Session) => void;
  /** 顯示 API 錯誤。 */ report: (message: string) => void;
}
export default function NewProjectPicker({ model, effort, onCreated, report }: Props) {
  const { data: templates = [] } = useSWR<Template[]>('/templates', api);
  /** 建立期間停用按鈕，避免重複建立聊天。 */
  const [busy, setBusy] = useState(false);
  /** 以選取的範本建立聊天；連接失敗時伺服器不會留下空聊天。 */
  async function start(template: Template) {
    if (!model) { report('請先連接 Codex 帳戶並選擇模型'); return; }
    setBusy(true);
    try { onCreated(await api<Session>('/sessions', { method: 'POST', body: JSON.stringify({ title: `新專案：${template.name}`.slice(0, 100), model, effort, templateId: template.id }) })); }
    catch (error) { report(error instanceof Error ? error.message : '無法從範本建立聊天'); }
    finally { setBusy(false); }
  }
  if (!templates.length) return null;
  return <div className="quick-features">{templates.map(template => <button key={template.id} className="feature-card" disabled={busy} onClick={() => void start(template)}><span className="feature-card-icon tone-2"><LayoutTemplate size={20} /></span><strong>從「{template.name}」建立新專案</strong><p>{template.description || template.root}</p></button>)}</div>;
}
