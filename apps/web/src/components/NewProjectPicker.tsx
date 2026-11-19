/** @file 新聊天歡迎畫面的「從範本建立新專案」；選擇範本後先勾選能力，確認後才建立聊天並唯讀連接範本。 */
import { useState } from 'react';
import useSWR from 'swr';
import { LayoutTemplate } from 'lucide-react';
import { api, type Session, type Template } from './api';
import CapabilitySelector from './CapabilitySelector';

interface Props {
  /** 目前選取的模型。 */ model: string;
  /** 目前的推理強度。 */ effort: string;
  /** 建立後切換到新聊天。 */ onCreated: (session: Session) => void;
  /** 顯示 API 錯誤。 */ report: (message: string) => void;
}
export default function NewProjectPicker({ model, effort, onCreated, report }: Props) {
  const { data: templates = [] } = useSWR<Template[]>('/templates', api);
  /** 正在勾選能力的範本；null 表示對話框未開啟。 */
  const [picking, setPicking] = useState<Template | null>(null);
  if (!templates.length) return null;
  return <><div className="quick-features">{templates.map(template => <button key={template.id} className="feature-card" onClick={() => setPicking(template)}><span className="feature-card-icon tone-2"><LayoutTemplate size={20} /></span><strong>從「{template.name}」建立新專案</strong><p>{template.description || template.root}</p></button>)}</div>
    {picking && <CapabilitySelector key={picking.id} template={picking} model={model} effort={effort} report={report} onCreated={onCreated} close={() => setPicking(null)} />}</>;
}
