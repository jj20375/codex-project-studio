/** @file 允許上傳的檔案類型與檔頭比對。清單必須與 API 的 FileTypes.cs 完全一致（API 測試會比對兩邊），新增類型時兩邊一起改；副檔名只決定要比對哪一種檔頭，真正的判斷依據是檔案內容。 */

/** 一種允許的檔案類型。 */
export interface FileType {
  /** 下載時回應的 Content-Type。 */ contentType: string;
  /** 是否可以在瀏覽器內直接顯示；其他類型一律以附件下載。 */ inline: boolean;
  /** 檢查檔頭（最多前 4096 位元組）是否符合這個類型。 */ matches: (head: Buffer) => boolean;
}

/**
 * 檔頭從指定位置開始是否為指定的位元組。
 * @param head 檔頭。
 * @param offset 起始位置。
 * @param bytes 預期內容。
 * @returns 是否相符。
 */
function startsWith(head: Buffer, offset: number, bytes: readonly number[]): boolean {
  return head.length >= offset + bytes.length && bytes.every((byte, index) => head[offset + index] === byte);
}

/** ZIP 容器（Office 文件也是）。 */
const zip = (head: Buffer) => startsWith(head, 0, [0x50, 0x4b, 0x03, 0x04]);
/** 純文字：不含 NUL 且是合法的 UTF-8（檔頭可能切在多位元組字元中間，結尾最多容許 3 個位元組不完整）。 */
const text = (head: Buffer) => {
  if (head.includes(0)) return false;
  for (let trim = 0; trim <= 3 && trim <= head.length; trim += 1) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, head.length - trim));
      return true;
    } catch {
      // 可能是最後一個字元被切斷，少看一個位元組再試
    }
  }
  return false;
};

/** 允許的類型，鍵為小寫副檔名。 */
export const allowedFileTypes: Readonly<Record<string, FileType>> = {
  pdf: { contentType: 'application/pdf', inline: true, matches: head => startsWith(head, 0, [0x25, 0x50, 0x44, 0x46, 0x2d]) },
  png: { contentType: 'image/png', inline: true, matches: head => startsWith(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  jpg: { contentType: 'image/jpeg', inline: true, matches: head => startsWith(head, 0, [0xff, 0xd8, 0xff]) },
  jpeg: { contentType: 'image/jpeg', inline: true, matches: head => startsWith(head, 0, [0xff, 0xd8, 0xff]) },
  gif: { contentType: 'image/gif', inline: true, matches: head => startsWith(head, 0, [0x47, 0x49, 0x46, 0x38]) },
  webp: { contentType: 'image/webp', inline: true, matches: head => startsWith(head, 0, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, 8, [0x57, 0x45, 0x42, 0x50]) },
  mp4: { contentType: 'video/mp4', inline: false, matches: head => startsWith(head, 4, [0x66, 0x74, 0x79, 0x70]) },
  zip: { contentType: 'application/zip', inline: false, matches: zip },
  docx: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', inline: false, matches: zip },
  xlsx: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', inline: false, matches: zip },
  pptx: { contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', inline: false, matches: zip },
  txt: { contentType: 'text/plain; charset=utf-8', inline: false, matches: text },
  csv: { contentType: 'text/csv; charset=utf-8', inline: false, matches: text },
};

/** 比對檔頭時讀取的位元組數。 */
export const signatureBytes = 4096;

/**
 * 檔案內容是否符合宣告的副檔名。
 * @param input 副檔名與檔頭。
 * @returns 副檔名不在允許清單或檔頭不符時為 false。
 */
export function matchesFileType({ ext, head }: { ext: string; head: Buffer }): boolean {
  const type = Object.hasOwn(allowedFileTypes, ext) ? allowedFileTypes[ext] : undefined;
  return type !== undefined && head.length > 0 && type.matches(head);
}
