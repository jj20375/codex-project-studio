/** @file 從範本建立新專案前的能力勾選對話框：顯示必要、連帶與互斥關係及交付程度；最終組合由 API 重新解析。 */
import { useState } from 'react';
import useSWR from 'swr';
import { FolderOpen, X } from 'lucide-react';
import { api, type BlueprintPlan, type BlueprintVersion, type Capability, type Resolution, type Session, type Template, type TemplateCapabilities } from './api';
import { dependentsOf, groupNames, statusNames } from './capabilitySelection';

interface Props {
  /** 要據以建立專案的範本。 */ template: Template;
  /** 目前選取的模型。 */ model: string;
  /** 目前的推理強度。 */ effort: string;
  /** 建立成功後切換到新聊天。 */ onCreated: (session: Session) => void;
  /** 顯示 API 錯誤與無法取消的原因。 */ report: (message: string) => void;
  /** 關閉對話框，不建立聊天。 */ close: () => void;
}
export default function CapabilitySelector({ template, model, effort, onCreated, report, close }: Props) {
  const { data: reference, error: referenceError } = useSWR<TemplateCapabilities>(`/templates/${template.id}/capabilities`, api);
  const { data: versions, error: versionsError } = useSWR<BlueprintVersion[]>(`/templates/${template.id}/blueprints`, api);
  /** null 採最新發布版本，空字串沿用原參考範本流程。 */
  const [versionChoice, setVersionChoice] = useState<string | null>(null);
  /** 作為套版參數的專案代號。 */
  const [projectName, setProjectName] = useState('');
  const version = versionChoice ?? versions?.[0]?.version ?? '';
  const release = versions?.find(row => row.version === version);
  const data = release ?? reference;
  /** 使用者明確勾選的代號；null 表示尚未調整，沿用範本預設。連帶項目不存在這裡，才能持續顯示是誰要求的。 */
  const [chosen, setChosen] = useState<string[] | null>(null);
  /** 專案完成後要匯出的上層資料夾；空字串表示不預先指定，之後在匯出對話框再選。 */
  const [destinationParent, setDestinationParent] = useState('');
  /** 匯出的新資料夾名稱，未手動改過時沿用專案代號。 */
  const [destinationName, setDestinationName] = useState<string | null>(null);
  /** 建立期間停用控制項，避免重複建立聊天。 */
  const [busy, setBusy] = useState(false);
  const selected = chosen ?? data?.defaults ?? [];
  /** 每次勾選變動都請伺服器解析，畫面與實際建立使用同一套規則；保留上一次結果避免閃爍。 */
  const resolvePath = release ? `/templates/${template.id}/blueprints/resolve` : `/templates/${template.id}/resolve`;
  const { data: resolution, error: resolutionError } = useSWR<Resolution>(
    data ? [resolvePath, version, ...selected] : null,
    ([path, version, ...ids]: string[]) => api<Resolution>(path, {
      method: 'POST', body: JSON.stringify({ selected: ids, ...(version ? { version } : {}) }),
    }),
  );
  const folderName = destinationName ?? projectName;
  /** 由主機原生視窗選擇存放位置；沒有指定時不影響建立。 */
  async function pickDestination() {
    try { setDestinationParent((await api<{ path: string }>('/templates/pick', { method: 'POST' })).path); }
    catch (error) { report(error instanceof Error ? error.message : '無法開啟資料夾選擇視窗'); }
  }
  const validName = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(projectName) && projectName.length <= 64;
  const { data: plan, error: planError } = useSWR<BlueprintPlan>(
    release && validName && resolution && !resolution.conflicts.length && !resolution.unavailable.length
      ? [`/templates/${template.id}/blueprints/plan`, version, projectName, ...selected] : null,
    ([path, version, name, ...selected]: string[]) => api<BlueprintPlan>(path, {
      method: 'POST', body: JSON.stringify({ version, name, selected }),
    }),
  );
  const items = data?.items ?? [];
  const active = resolution?.capabilities ?? [];
  /** 以代號取顯示名稱，用於原因與衝突訊息。 */
  const label = (id: string) => items.find(item => item.id === id)?.name ?? id;
  /** 勾選直接加入；取消時先列出會連帶取消的能力，由使用者決定一併取消或保留。 */
  function toggle(item: Capability) {
    // 單選群組（資料庫種類）：選新的一項時移除同群組的其他項目；已選的項目不能直接取消，改選其他項目即可
    if (item.choice) {
      if (active.includes(item.id)) return;
      const siblings = items.filter(row => row.choice === item.choice).map(row => row.id);
      setChosen([...selected.filter(id => !siblings.includes(id)), item.id]);
      return;
    }
    if (!active.includes(item.id)) { setChosen([...selected, item.id]); return; }
    const dependents = dependentsOf({ items, active, id: item.id });
    const locked = dependents.filter(id => items.find(row => row.id === id)?.level === 'required');
    if (locked.length) { report(`「${item.name}」是必要能力「${locked.map(label).join('、')}」的依賴，無法取消`); return; }
    if (dependents.length && !window.confirm(`取消「${item.name}」會連帶取消：${dependents.map(label).join('、')}。\n確定一併取消嗎？按「取消」可保留原設定。`)) return;
    setChosen(selected.filter(id => id !== item.id && !dependents.includes(id)));
  }
  /** 送出使用者的勾選；伺服器會重新解析並拒絕互斥或未提供的組合。 */
  async function create() {
    if (!model) { report('請先連接 Codex 帳戶並選擇模型'); return; }
    setBusy(true);
    try {
      onCreated(await api<Session>('/sessions', {
        method: 'POST',
        body: JSON.stringify({
          title: `新專案：${release ? projectName : template.name}`.slice(0, 100), model, effort, templateId: template.id, capabilities: selected,
          ...(destinationParent ? { destination: { parent: destinationParent, name: folderName } } : {}),
          ...(release && plan ? { blueprint: { version, name: projectName, digest: plan.digest } } : {}),
        }),
      }));
      close();
    }
    catch (error) { report(error instanceof Error ? error.message : '無法從範本建立聊天'); setBusy(false); }
  }
  const activeItems = items.filter(item => active.includes(item.id));
  /** 尚無可執行模組的啟用項目數，提醒使用者這些會由 AI 依規範實作。 */
  const notReady = activeItems.filter(item => !release?.modules[item.id] && item.group !== 'rules' && item.status !== 'ready').length;
  const blocked = (!!destinationParent && !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(folderName)) || !versions || !!versionsError || !!version && !plan || !resolution || resolution.conflicts.length > 0 || resolution.unavailable.length > 0;
  return <div className="local-folders-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="capability-title" className="local-folders-dialog capability-dialog">
    <header><h2 id="capability-title">從「{template.name}」建立新專案</h2><button className="icon-button" aria-label="關閉能力勾選" onClick={close}><X size={18} /></button></header>
    <p className="form-hint">勾選這個專案需要的能力。必要項目不能取消；勾選有相依的項目時會自動連帶加入並說明原因。{data && <>（能力目錄 {data.catalogVersion}，範本設定第 {data.templateVersion} 版）</>}</p>
    {(versionsError || resolutionError || (!release && referenceError)) && <p role="alert">{(versionsError || resolutionError || referenceError).message}</p>}
    {!!versions?.length && <fieldset className="capability-group blueprint-panel">
      <legend>建立方式</legend>
      <label>架構版本<select value={version} disabled={busy} onChange={event => { setVersionChoice(event.target.value); setChosen(null); }}>
        {versions.map(row => <option key={row.version} value={row.version}>架構藍圖 {row.version}</option>)}
        <option value="">參考範本，由 Codex 規劃</option>
      </select></label>
      {release && <label>專案代號<input value={projectName} disabled={busy} onChange={event => setProjectName(event.target.value)} maxLength={64} placeholder="customer-portal" /></label>}
    </fieldset>}
    <fieldset className="capability-group blueprint-panel">
      <legend>專案存放位置</legend>
      <label>上層資料夾（選填）<input value={destinationParent} disabled={busy} onChange={event => setDestinationParent(event.target.value)} placeholder="/Users/me/projects" /></label>
      <button type="button" className="text-button" disabled={busy} onClick={() => void pickDestination()}><FolderOpen size={15} />選擇位置</button>
      {destinationParent && <label>資料夾名稱<input value={folderName} disabled={busy} onChange={event => setDestinationName(event.target.value)} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]{0,63}" placeholder="my-new-app" /></label>}
      <p className="form-hint">專案在工作區的隱藏目錄內開發與驗證，完成後按「匯出專案」複製到這裡；有指定的話匯出時會預填，不會自動寫入主機。建立前會確認位置存在且資料夾尚未存在。</p>
    </fieldset>
    {!data ? <p className="form-hint">讀取能力清單中…</p> : groupNames.map(group => { const rows = items.filter(item => item.group === group.id); return rows.length ? <fieldset key={group.id} className="capability-group"><legend>{group.label}</legend>{rows.map(item => { const reason = resolution?.added.find(entry => entry.id === item.id); return <label key={item.id} className="capability-row"><input type={item.choice ? 'radio' : 'checkbox'} name={item.choice} checked={active.includes(item.id)} disabled={busy || !resolution || item.level === 'required'} onChange={() => toggle(item)} /><span><strong>{item.name}</strong><em className={'capability-status ' + item.status}>{release?.modules[item.id] ? `附骨架 v${release.modules[item.id].version}` : statusNames[item.status]}</em>{item.level === 'required' && <em className="capability-note">必要</em>}{reason && <em className="capability-note">連帶：由「{label(reason.requiredBy)}」要求</em>}<small>{item.summary}</small></span></label>; })}</fieldset> : null; })}
    {resolution && resolution.conflicts.length > 0 && <div role="alert" className="capability-alert">{resolution.conflicts.map(pair => <p key={pair.id + pair.with}>「{label(pair.id)}」與「{label(pair.with)}」不能同時啟用，請取消其中一項。</p>)}</div>}
    {resolution && resolution.unavailable.length > 0 && <div role="alert" className="capability-alert"><p>此範本未提供這些能力或其依賴：{resolution.unavailable.map(label).join('、')}。</p></div>}
    {data && <details className="capability-details"><summary>進階：查看導入的規範與驗證（{activeItems.length} 項）</summary>{activeItems.map(item => <div key={item.id}><strong>{item.name}</strong><ul>{item.rules.map(rule => <li key={rule}>{rule}</li>)}{item.verification.map(check => <li key={check}>驗證：{check}</li>)}</ul></div>)}</details>}
    {planError && <p role="alert">{planError.message}</p>}
    {plan && <details open className="capability-details"><summary>將建立 {plan.files.length} 個檔案</summary>
      <ul>{plan.files.map(path => <li key={path}><code>{path}</code></li>)}</ul>
    </details>}
    <p className="form-hint">將導入 {activeItems.length} 項能力{notReady > 0 && <>，其中 {notReady} 項需依規範實作與驗證</>}。{release ? '確認後會在工作區建立藍圖骨架。' : 'Codex 會先確認專案用途與資料夾結構。'}</p>
    <div className="capability-actions"><button type="button" className="text-button" onClick={close}>取消</button><button type="button" className="primary-button" disabled={busy || blocked} onClick={() => void create()}>{busy ? '建立中…' : release ? '確認建立專案' : '建立專案聊天'}</button></div>
  </section></div>;
}
