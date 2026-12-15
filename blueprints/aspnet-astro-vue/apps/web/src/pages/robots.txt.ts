/** @file robots.txt（公開網站能力）：排除後台、登入與通知頁；設定對外網址（PUBLIC_SITE_URL）時附上 sitemap 位置。掛在子路徑時，搜尋引擎只讀網域根目錄的 robots.txt，須由前置網站另外提供。 */
import type { APIRoute } from 'astro';
import { appPath } from '@/shared/routing/appPath';
import { privatePaths } from '@/shared/site/siteConfig';

/**
 * 產生 robots.txt。
 * @param context Astro 提供的 site 設定。
 * @returns 純文字回應。
 */
export const GET: APIRoute = ({ site }) => {
  const lines = ['User-agent: *', ...privatePaths.map(path => `Disallow: ${appPath(path)}`)];
  if (site) lines.push(`Sitemap: ${new URL(appPath('/sitemap.xml'), site).href}`);
  return new Response(`${lines.join('\n')}\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
};
