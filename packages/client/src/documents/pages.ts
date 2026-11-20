// A readable item's text as pages (documents/DocumentReader.tsx): a line of just "---" is a page break; a stretch
// longer than a page runs on, cut between paragraphs (inside one only when a paragraph is itself too long).

/** About what fits on the page without scrolling. */
export const PAGE_CHARS = 1400;

/** One long paragraph, cut at sentence ends (else spaces) into pieces no longer than `max`. */
function cutParagraph(p: string, max: number): string[] {
  const out: string[] = [];
  let rest = p;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
    const cut = at > max / 2 ? at + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest ? [...out, rest] : out;
}

export function pagesOf(text: string, max = PAGE_CHARS): string[] {
  const pages: string[] = [];
  for (const section of text.split(/^\s*---\s*$/m)) {
    let page = '';
    for (const para of section.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).flatMap(p => cutParagraph(p, max))) {
      if (page && page.length + 2 + para.length > max) { pages.push(page); page = ''; }
      page = page ? `${page}\n\n${para}` : para;
    }
    if (page) pages.push(page);
  }
  return pages.length ? pages : [''];
}
