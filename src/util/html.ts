const entities: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
};

/** Cheap, dependency-free HTML -> readable text. Good enough for Moodle intros/forum posts. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(
      /<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, text: string) => `${text.replace(/<[^>]+>/g, '')} (${href})`,
    )
    .replace(/<[^>]+>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/g, (m) => entities[m] ?? m)
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Aules course names carry GVA noise: "Programació'-'1CFSL   1788505300". */
export function cleanCourseName(n: string | undefined | null): string {
  return (n ?? '')
    .replace(/'-'.*$/, '')
    .replace(/\s+\d{8,}$/, '')
    .replace(/^\d{4}-\d{4}-/, '')
    .trim();
}
