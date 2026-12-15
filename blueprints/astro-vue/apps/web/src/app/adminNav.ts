/** @file 管理選單：基礎功能寫在這裡，勾選的能力在自己的頁面資料夾放 _components/navEntry.ts（例如 pages/admin/tenants/_components/navEntry.ts）即自動加入，不修改這個檔案。 */
import type { CurrentUser } from '@/shared/types/authTypes';

/** 管理選單的一個項目。 */
export interface AdminLink {
  /** 站內路徑（不含對外前綴，顯示時經 appPath 組合），例如 /admin/users。 */ href: string;
  /** 顯示文字。 */ label: string;
  /** 需要的權限；沒有這個權限就不顯示（只影響顯示，後端仍會檢查）。 */ permission: string;
  /** 排序，數字小的在前。 */ order: number;
}

/** 基礎功能的選單。 */
const baseLinks: AdminLink[] = [
  { href: '/admin/users', label: '帳號', permission: 'user.read', order: 10 },
  { href: '/admin/roles', label: '角色權限', permission: 'role.read', order: 20 },
  { href: '/admin/audit-logs', label: '稽核紀錄', permission: 'audit_log.read', order: 90 },
];

/** 各能力頁面資料夾內的 navEntry.ts。 */
const moduleLinks = Object.values(import.meta.glob<{ default: AdminLink }>('../pages/admin/*/_components/navEntry.ts', { eager: true })).map(entry => entry.default);

/**
 * 登入者看得到的管理選單。
 * @param user 登入者。
 * @returns 依排序排列的連結。
 */
export function visibleAdminLinks(user: CurrentUser | null): AdminLink[] {
  return [...baseLinks, ...moduleLinks].filter(link => user?.permissions.includes(link.permission)).sort((left, right) => left.order - right.order);
}
