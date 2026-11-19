/** @file 共用卡片外框；重複出現的內容區塊一律改用此元件，修改外觀只需改這裡。 */
import type { ReactNode } from 'react';

/** 卡片語氣，決定邊框顏色；新增語氣時同步更新 toneColors。 */
export type CardTone = 'neutral' | 'success' | 'danger';

/** 卡片元件的契約。 */
export interface CardProps {
  /** 區塊標題，由使用頁面提供，顯示為第二層標題。 */
  title: string;
  /** 外觀語氣，表達內容的狀態；省略時為 neutral。 */
  tone?: CardTone;
  /** 卡片內容，由使用頁面決定。 */
  children: ReactNode;
}

/** 各語氣的邊框色集中定義，使用處只傳語氣，不寫死顏色。 */
const toneColors: Record<CardTone, string> = {
  neutral: '#d0d7de',
  success: '#2da44e',
  danger: '#cf222e',
};

/** 以一致的外框、間距與標題呈現一個內容區塊。 */
export default function Card({ title, tone = 'neutral', children }: CardProps) {
  return (
    <section
      style={{
        border: `1px solid ${toneColors[tone]}`,
        borderRadius: 8,
        padding: 16,
        marginBlock: 16,
      }}
    >
      <h2 style={{ margin: '0 0 8px', fontSize: '1.125rem' }}>{title}</h2>
      {children}
    </section>
  );
}
