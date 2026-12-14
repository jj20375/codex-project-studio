/** @file 首頁私有的服務狀態區塊，涵蓋等待、成功及失敗；外框沿用共用 Card，不自行定義樣式。 */
import { useEffect, useState } from 'react';
import Card, { type CardTone } from '@/app/components/Card';
import { fetchStatus } from '@/shared/api/statusApi';

/** 服務狀態區要顯示的內容。 */
interface StatusView {
  /** 給使用者看的狀態說明。 */
  message: string;
  /** 卡片語氣：等待為 neutral、可用為 success、異常為 danger。 */
  tone: CardTone;
}

/** 在頁面掛載時查詢 API，讓開發者驗證前後端連線。 */
export default function StatusCard() {
  /** 服務狀態區目前顯示的文字與對應語氣，由 API 查詢結果更新。 */
  const [status, setStatus] = useState<StatusView>({
    message: '正在確認服務狀態',
    tone: 'neutral',
  });
  useEffect(() => {
    let active = true;
    void fetchStatus()
      .then((available) => {
        if (active)
          setStatus(
            available
              ? { message: '服務可用', tone: 'success' }
              : { message: '服務暫時無法使用', tone: 'danger' },
          );
      })
      .catch(() => {
        if (active) setStatus({ message: '無法連線 API', tone: 'danger' });
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <Card title="服務狀態" tone={status.tone}>
      <p role="status">{status.message}</p>
    </Card>
  );
}
