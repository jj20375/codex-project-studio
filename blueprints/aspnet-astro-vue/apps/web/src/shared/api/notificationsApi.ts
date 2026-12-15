/** @file 站內通知 API 的封裝（站內通知能力）：列出自己的通知、未讀數、標示已讀，以及從管理頁發送公告。通知是否看得到由後端依目前權限決定。 */
import { requestJson } from './apiClient';

/** 一則通知，對應後端 NotificationResponse。 */
export interface AppNotification {
  /** 識別碼。 */ id: number;
  /** 類型代號（例如 announcement）。 */ typeCode: string;
  /** 標題。 */ title: string;
  /** 內文；沒有時為 null。 */ body: string | null;
  /** 點選後前往的站內路徑（不含對外前綴）；沒有時為 null。 */ linkPath: string | null;
  /** 產生時間（ISO 8601）。 */ createdAt: string;
  /** 已讀時間（ISO 8601）；未讀為 null。 */ readAt: string | null;
}

/** 通知列表，對應後端 NotificationListResponse。 */
export interface NotificationPage {
  /** 符合條件的總筆數。 */ total: number;
  /** 未讀筆數。 */ unreadCount: number;
  /** 頁碼。 */ page: number;
  /** 每頁筆數。 */ pageSize: number;
  /** 這一頁的通知（未讀在前、新的在前）。 */ items: AppNotification[];
}

/** 發送公告的內容，對應後端 SendNotificationRequest。 */
export interface NewAnnouncement {
  /** 標題（1～200 字）。 */ title: string;
  /** 內文（最多 2000 字）。 */ body: string | null;
  /** 站內連結（以 / 開頭）。 */ linkPath: string | null;
  /** 收件人帳號。 */ userIds: number[];
  /** 收件人必須擁有的權限；不限時為 null。 */ permissionCode: string | null;
}

/** 新通知推送給線上收件人的事件名稱，與後端一致。 */
export const notificationCreatedEvent = 'notification.created';

/**
 * 列出自己的通知。
 * @param input 是否只列未讀、頁碼、每頁筆數與取消訊號。
 * @returns 這一頁的通知與未讀數。
 */
export function listNotificationsApi({ unread = false, page = 1, pageSize = 10, signal }: { unread?: boolean; page?: number; pageSize?: number; signal?: AbortSignal }): Promise<NotificationPage> {
  const params = new URLSearchParams({ unread: String(unread), page: String(page), pageSize: String(pageSize) });
  return requestJson<NotificationPage>({ url: `/api/notifications?${params}`, signal, fallback: '無法取得通知' });
}

/**
 * 查詢自己的未讀數。
 * @returns 未讀筆數。
 */
export async function unreadCountApi(): Promise<number> {
  return (await requestJson<{ unreadCount: number }>({ url: '/api/notifications/unread-count', fallback: '無法取得未讀數' })).unreadCount;
}

/**
 * 把一則通知標成已讀。
 * @param id 通知識別碼。
 */
export function markNotificationReadApi(id: number): Promise<void> {
  return requestJson<void>({ url: `/api/notifications/${id}/read`, method: 'POST', fallback: '無法標示已讀' });
}

/** 把自己的通知全部標成已讀。 */
export function markAllNotificationsReadApi(): Promise<void> {
  return requestJson<void>({ url: '/api/notifications/read-all', method: 'POST', fallback: '無法標示已讀' });
}

/**
 * 發送公告。
 * @param announcement 內容與收件人。
 * @returns 實際收到的人數。
 */
export async function sendAnnouncementApi(announcement: NewAnnouncement): Promise<number> {
  return (await requestJson<{ deliveredCount: number }>({ url: '/api/notifications/send', method: 'POST', body: announcement, fallback: '發送失敗' })).deliveredCount;
}
