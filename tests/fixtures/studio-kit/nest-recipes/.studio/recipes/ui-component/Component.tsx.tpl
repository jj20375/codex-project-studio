/** @file 共用介面元件 {{name.pascal}}；樣式集中在這裡，頁面只傳入內容。 */
import type { ReactNode } from 'react';

/** {{name.pascal}} 的輸入。 */
export interface {{name.pascal}}Props {
  /** 元件內容。 */
  children: ReactNode;
}

/** 顯示 {{name.kebab}} 區塊。 */
export default function {{name.pascal}}({ children }: {{name.pascal}}Props) {
  return <div className="{{name.kebab}}">{children}</div>;
}
