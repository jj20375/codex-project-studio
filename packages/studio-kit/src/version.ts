/** @file 提供 studio 工具版本；打包時由 esbuild 注入，直接以原始碼執行（測試）時使用開發版本號。 */
declare const STUDIO_VERSION: string | undefined;

/** 工具版本，寫入 lock.json 與輸出標題，讓使用者知道結果由哪一版工具產生。 */
export const toolVersion: string = typeof STUDIO_VERSION === 'string' ? STUDIO_VERSION : '0.0.0-dev';
