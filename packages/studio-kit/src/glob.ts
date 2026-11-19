/** @file 以 picomatch 比對專案相對路徑；集中設定 dot 選項並快取已編譯的樣式，讓 .github 等隱藏資料夾也受規則約束。 */
import picomatch from 'picomatch';

/** 已編譯的 glob，同一份規範會重複比對上千個檔案。 */
const cache = new Map<string, (path: string) => boolean>();

/** 建立比對函式；任一樣式符合即為 true，空清單永遠不符合。 @param patterns 單一或多個 glob。 @returns 比對函式。 */
export function globMatcher(patterns: string | readonly string[]): (path: string) => boolean {
  const list = typeof patterns === 'string' ? [patterns] : patterns;
  const matchers = list.map(pattern => {
    let matcher = cache.get(pattern);
    if (!matcher) {
      matcher = picomatch(pattern, { dot: true });
      cache.set(pattern, matcher);
    }
    return matcher;
  });
  return path => matchers.some(matcher => matcher(path));
}
