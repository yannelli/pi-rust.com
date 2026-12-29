/** The standalone report has no site scripts. Label the Markdown tables at build time. */
export function benchmarkTables(html: string): string {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (table: string, contents: string) => {
    const headings = [...contents.matchAll(/<th\b[^>]*>([^<]*)<\/th>/g)].map((m) => m[1].trim());
    if (headings.length < 3) return `<div class="table">${table}</div>`;

    const tasks = headings[0] === 'Task' && headings[1] === 'Prompt';
    const rows = contents.replace(/<tr>([\s\S]*?)<\/tr>/g, (_, cells: string) => {
      let column = 0;
      const labeled = cells.replace(/<th\b/g, '<th scope="col" role="columnheader"').replace(/<td\b/g, () => {
        const label = headings[column++] ?? '';
        const mobile = tasks && label === 'Recorded length (s)' ? 'Time (s)' : label;
        return `<td role="cell" data-label="${mobile.replaceAll('"', '&quot;')}"`;
      });
      return `<tr role="row">${labeled}</tr>`;
    });
    return `<div class="table table--stack${tasks ? ' tasks' : ''}"><table role="table">${rows}</table></div>`;
  });
}
