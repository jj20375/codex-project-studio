/** @file 公開網站能力的管理選單項目（最新消息）；adminNav 自動收集，不需修改基礎選單。 */
import type { AdminLink } from '@/app/adminNav';

/** 最新消息。 */
const link: AdminLink = { href: '/admin/news', label: '最新消息', permission: 'news_post.read', order: 80 };

export default link;
