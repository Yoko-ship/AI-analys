export const pages = { home: '/', news: '/news', market: '/market' };

export function assertPublicPage(body) {
  const blocked = /just a moment|verify you are human|только для администратор|только администраторам|administrators only|faqat administratorlar/i;
  if (body.length < 200 || blocked.test(body)) throw new Error('Public website content is unavailable');
}
