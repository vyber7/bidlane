/** The label and value pairs of the first description list in rendered page markup, as plain text. */
export function vehicleFactsIn(html: string): [string, string][] {
  const list = html.slice(html.indexOf("<dl"), html.indexOf("</dl>"));
  const text = (markup: string) => markup.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  return [...list.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map(([, label, value]) => [text(label), text(value)]);
}
