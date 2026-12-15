/** @file 站內通知能力的管理選單項目（發送通知）；adminNav 自動收集，不需修改基礎選單。 */
import type { AdminLink } from '@/app/adminNav';

/** 發送通知。 */
const link: AdminLink = { href: '/admin/notifications', label: '發送通知', permission: 'notification.create', order: 70 };

export default link;
