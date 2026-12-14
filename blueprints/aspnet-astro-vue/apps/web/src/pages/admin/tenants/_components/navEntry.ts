/** @file 多組織能力的管理選單項目；adminNav 自動收集，不需修改基礎選單。 */
import type { AdminLink } from '@/app/adminNav';

/** 租戶管理（只有平台管理員看得到）。 */
const link: AdminLink = { href: '/admin/tenants', label: '租戶', permission: 'tenant.read', order: 5 };

export default link;
