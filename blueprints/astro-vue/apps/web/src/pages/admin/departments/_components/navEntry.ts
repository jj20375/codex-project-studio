/** @file 部門樹能力的管理選單項目；adminNav 自動收集，不需修改基礎選單。 */
import type { AdminLink } from '@/app/adminNav';

/** 部門管理。 */
const link: AdminLink = { href: '/admin/departments', label: '部門', permission: 'department.read', order: 15 };

export default link;
