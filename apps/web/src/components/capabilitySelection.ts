/** @file 能力勾選畫面的顯示文字與取消時的影響計算；最終的相依與衝突仍由 API 解析，這裡只服務操作體驗。 */
import type { Capability } from './api';

/** 分組標題與顯示順序。 */
export const groupNames: Array<{ /** 分組代號。 */ id: Capability['group']; /** 區塊標題。 */ label: string }> = [{ id: 'rules', label: '共同開發規範' }, { id: 'modules', label: '產品模組' }, { id: 'database', label: '資料庫' }, { id: 'topology', label: '入口拓撲' }, { id: 'delivery', label: '交付方式' }];
/** 交付程度的中文顯示，讓使用者知道哪些只有規範、哪些尚在規劃。 */
export const statusNames: Record<Capability['status'], string> = { planned: '規劃中', rules_ready: '僅規範就緒', template_pending: '程式範本待驗證', ready: '可建立' };
/** 範本管理頁的設定選項。 */
export const levelNames: Record<Capability['level'], string> = { required: '必要', default: '預設啟用', optional: '選配', off: '不提供' };
/** 找出取消某項能力時會連帶失效的已啟用能力（含間接依賴），供確認訊息列出。 @param input 能力清單、目前啟用的代號與要取消的代號。 @returns 受影響的代號，依清單順序。 */
export function dependentsOf({ items, active, id }: { items: Array<Pick<Capability, 'id' | 'requires'>>; active: string[]; id: string }): string[] {
  /** 已確認受影響的代號；逐輪擴大直到沒有新增。 */
  const affected = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const item of items) {
      if (item.id === id || affected.has(item.id) || !active.includes(item.id)) continue;
      if (item.requires.some(dependency => dependency === id || affected.has(dependency))) { affected.add(item.id); grew = true; }
    }
  }
  return items.filter(item => affected.has(item.id)).map(item => item.id);
}
