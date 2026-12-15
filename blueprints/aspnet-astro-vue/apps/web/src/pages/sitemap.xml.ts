/** @file sitemap.xml（公開網站能力）：建置時列出公開頁面的絕對網址；需要設定對外網址（PUBLIC_SITE_URL），沒有設定時輸出空的清單，避免產生錯誤的網址。後台、登入與通知頁不列入。 */
import type { APIRoute } from 'astro';
import { appPath } from '@/shared/routing/appPath';
import { publicPages } from '@/shared/site/siteConfig';

/**
 * 產生 sitemap。
 * @param context Astro 提供的 site 設定。
 * @returns XML 回應。
 */
export const GET: APIRoute = ({ site }) => {
  const urls = site ? publicPages.map(path => `  <url><loc>${new URL(appPath(path), site).href}</loc></url>`) : [];
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n');
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
};
