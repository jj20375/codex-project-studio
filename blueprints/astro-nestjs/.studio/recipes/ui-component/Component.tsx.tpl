/** @file 介面元件 {{name.pascal}}；外框沿用 Card，頁面只傳入內容。 */
import type { ReactNode } from 'react';
import Card from '@/app/components/Card';

/** {{name.pascal}} 的輸入。 */
export interface {{name.pascal}}Props {
  /** 區塊標題，由使用頁面提供。 */
  title: string;
  /** 區塊內容，由使用頁面決定。 */
  children: ReactNode;
}

/** 以一致的外框顯示 {{name.kebab}} 區塊。 */
export default function {{name.pascal}}({ title, children }: {{name.pascal}}Props) {
  return <Card title={title}>{children}</Card>;
}
