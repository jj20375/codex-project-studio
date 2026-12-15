/** @file 受控附件能力的管理選單項目（檔案庫）；adminNav 自動收集，不需修改基礎選單。 */
import type { AdminLink } from '@/app/adminNav';

/** 檔案庫。 */
const link: AdminLink = { href: '/admin/files', label: '檔案庫', permission: 'file.read', order: 60 };

export default link;
