/**
 * Şablon, .frx XML ağacının kendisi olarak tutulur: tasarımcının tanımadığı öğe ve öznitelikler
 * de ağaçta kalır ve kaydederken aynen geri yazılır. Bütün işlemler yeni ağaç döndürür.
 */
export interface FrxNode {
  id: string;
  tag: string;
  attrs: Record<string, string>;
  children: FrxNode[];
  text?: string;
}

export type ReportFieldType = 'String' | 'Int32' | 'Decimal' | 'DateTime' | 'Boolean' | 'Image';
export interface ReportField { name: string; label: string; type: ReportFieldType }
export interface ReportDataSource { name: string; label: string; fields: ReportField[] }
export interface ReportSchema { name: string; dataSources: ReportDataSource[] }

/** Metin, hesaplama ve tabloda kullanılabilen alanlar; resim alanı yalnızca resim nesnesine bağlanır. */
export const textSchema = (schema: ReportSchema): ReportSchema => ({
  ...schema,
  dataSources: schema.dataSources.map((source) => ({ ...source, fields: source.fields.filter((field) => field.type !== 'Image') })).filter((source) => source.fields.length),
});

export const imageFields = (schema: ReportSchema): { value: string; label: string }[] => schema.dataSources.flatMap((source) =>
  source.fields.filter((field) => field.type === 'Image').map((field) => ({ value: `${source.name}.${field.name}`, label: field.label })));

/** FastReport'ta 1 mm = 3,78 birim (96 dpi piksel). */
export const MM = 3.78;

let nextId = 0;
export const node = (tag: string, attrs: Record<string, string> = {}, children: FrxNode[] = []): FrxNode =>
  ({ id: `n${++nextId}`, tag, attrs, children });

// ---------------------------------------------------------------- okuma / yazma

export function parseFrx(xml: string): FrxNode {
  const doc = new DOMParser().parseFromString(xml.replace(/^\uFEFF/, '').trim(), 'application/xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length > 0 || root.tagName !== 'Report') {
    throw new Error('Geçerli bir .frx şablonu değil.');
  }
  const convert = (element: Element): FrxNode => {
    const result = node(
      element.tagName,
      Object.fromEntries(Array.from(element.attributes, (item) => [item.name, item.value])),
      Array.from(element.children, convert),
    );
    if (element.children.length === 0 && element.textContent?.trim()) result.text = element.textContent;
    return result;
  };
  return convert(root);
}

const escapeXml = (value: string) =>
  value.replace(/[&<>"\u0000-\u001f]/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? `&#${char.charCodeAt(0)};`);

export function serializeFrx(root: FrxNode): string {
  const write = (item: FrxNode, indent: string): string => {
    const attrs = Object.entries(item.attrs).map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('');
    if (item.text !== undefined) {
      const text = item.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `${indent}<${item.tag}${attrs}>${text}</${item.tag}>\r\n`;
    }
    if (item.children.length === 0) return `${indent}<${item.tag}${attrs}/>\r\n`;
    return `${indent}<${item.tag}${attrs}>\r\n${item.children.map((child) => write(child, `${indent}  `)).join('')}${indent}</${item.tag}>\r\n`;
  };
  return `<?xml version="1.0" encoding="utf-8"?>\r\n${write(root, '')}`;
}

// ---------------------------------------------------------------- ağaç işlemleri

export const walk = (root: FrxNode): FrxNode[] => [root, ...root.children.flatMap(walk)];
export const find = (root: FrxNode, id: string | undefined) => walk(root).find((item) => item.id === id);
export const parentOf = (root: FrxNode, id: string) => walk(root).find((item) => item.children.some((child) => child.id === id));

export function update(root: FrxNode, id: string, change: (item: FrxNode) => FrxNode): FrxNode {
  if (root.id === id) return change(root);
  let changed = false;
  const children = root.children.map((child) => {
    const next = update(child, id, change);
    if (next !== child) changed = true;
    return next;
  });
  return changed ? { ...root, children } : root;
}

/** undefined verilen öznitelik silinir; böylece FastReport varsayılanı geçerli olur. */
export function setAttrs(root: FrxNode, id: string, values: Record<string, string | undefined>): FrxNode {
  return update(root, id, (item) => {
    const attrs = { ...item.attrs };
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete attrs[name];
      else attrs[name] = value;
    }
    return { ...item, attrs };
  });
}

export const append = (root: FrxNode, parentId: string, ...items: FrxNode[]) =>
  update(root, parentId, (parent) => ({ ...parent, children: [...parent.children, ...items] }));

export const remove = (root: FrxNode, ids: ReadonlySet<string>): FrxNode => ({
  ...root,
  children: root.children.filter((child) => !ids.has(child.id)).map((child) => remove(child, ids)),
});

export const num = (item: FrxNode, name: string, fallback = 0): number => {
  const value = Number.parseFloat(item.attrs[name] ?? '');
  return Number.isFinite(value) ? value : fallback;
};

export const fmt = (value: number) => String(Math.round(value * 100) / 100);

export function uniqueName(root: FrxNode, prefix: string): string {
  const used = new Set(walk(root).map((item) => item.attrs.Name));
  let index = 1;
  while (used.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

/** Kopyalanan alt ağaca yeni kimlik ve çakışmayan adlar verir. */
export function cloneInto(root: FrxNode, source: FrxNode): FrxNode {
  const used = new Set(walk(root).map((item) => item.attrs.Name));
  const clone = (item: FrxNode): FrxNode => {
    const attrs = { ...item.attrs };
    if (attrs.Name) {
      const prefix = attrs.Name.replace(/\d+$/, '') || 'Item';
      let index = 1;
      while (used.has(`${prefix}${index}`)) index += 1;
      attrs.Name = `${prefix}${index}`;
      used.add(attrs.Name);
    }
    return { ...item, id: node('').id, attrs, children: item.children.map(clone) };
  };
  return clone(source);
}

// ---------------------------------------------------------------- sayfa ve bantlar

export const isBand = (item: FrxNode) => item.tag.endsWith('Band');
export const isObject = (item: FrxNode) => /^(?!Report$).*Object$/.test(item.tag);
export const pagesOf = (root: FrxNode) => root.children.filter((item) => item.tag === 'ReportPage');

export function pageSize(page: FrxNode) {
  const width = num(page, 'PaperWidth', 210);
  const left = num(page, 'LeftMargin', 10);
  const right = num(page, 'RightMargin', 10);
  return {
    width, height: num(page, 'PaperHeight', 297), left, right,
    top: num(page, 'TopMargin', 10), bottom: num(page, 'BottomMargin', 10),
    contentWidth: (width - left - right) * MM,
  };
}

const PAGE_ORDER = [
  'ReportTitleBand', 'PageHeaderBand', 'ColumnHeaderBand', '*',
  'ColumnFooterBand', 'ReportSummaryBand', 'PageFooterBand', 'OverlayBand',
];

/** Bantları kâğıda basıldıkları sıraya dizer; dosyadaki sıra bundan farklı olabilir. */
export function orderedBands(page: FrxNode): { band: FrxNode; depth: number }[] {
  const expand = (band: FrxNode, depth: number): { band: FrxNode; depth: number }[] => {
    const inner = band.children.filter(isBand);
    const pick = (test: (tag: string) => boolean, level: number) =>
      inner.filter((item) => test(item.tag)).flatMap((item) => expand(item, level));
    const isHeader = (tag: string) => tag === 'DataHeaderBand';
    const isFooter = (tag: string) => tag === 'DataFooterBand' || tag === 'GroupFooterBand';
    return [
      ...pick(isHeader, depth),
      { band, depth },
      ...pick((tag) => tag === 'ChildBand', depth),
      ...pick((tag) => !isHeader(tag) && !isFooter(tag) && tag !== 'ChildBand', depth + 1),
      ...pick(isFooter, depth),
    ];
  };
  const rank = (tag: string) => {
    const index = PAGE_ORDER.indexOf(tag);
    return index < 0 ? PAGE_ORDER.indexOf('*') : index;
  };
  return page.children.filter(isBand)
    .map((band, index) => ({ band, index }))
    .sort((a, b) => rank(a.band.tag) - rank(b.band.tag) || a.index - b.index)
    .flatMap(({ band }) => expand(band, 0));
}

/** Sayfa genişliği değişince bantlar da yeni genişliğe uyar. */
export function setPage(root: FrxNode, pageId: string, values: Record<string, string | undefined>): FrxNode {
  const next = setAttrs(root, pageId, values);
  const page = find(next, pageId)!;
  const width = fmt(pageSize(page).contentWidth);
  return walk(page).filter(isBand).reduce((tree, band) => setAttrs(tree, band.id, { Width: width }), next);
}

export const createBand = (root: FrxNode, page: FrxNode, tag: string, height = 28.35, attrs: Record<string, string> = {}) =>
  node(tag, {
    Name: uniqueName(root, tag.replace(/Band$/, '')),
    Width: fmt(pageSize(page).contentWidth), Height: fmt(height), ...attrs,
  });

/** Veri bandını bir grup başlığının içine alır ve altına grup altlığı ekler. */
export function groupDataBand(root: FrxNode, page: FrxNode, dataBandId: string, field: string): FrxNode {
  const data = find(root, dataBandId)!;
  const header = createBand(root, page, 'GroupHeaderBand', 28.35, { Condition: `[${field}]` });
  const footer = createBand(root, page, 'GroupFooterBand');
  header.children = [
    node('TextObject', {
      Name: uniqueName(root, 'Text'), Left: '0', Top: '4.72', Width: '378', Height: '18.9',
      Text: `[${field}]`, Font: 'Arial, 10pt, style=Bold', VertAlign: 'Center',
    }),
    data, footer,
  ];
  return update(root, dataBandId, () => header);
}

/** Bandı siler. Grup başlığı silinirse içindeki veri bandı korunur, yalnızca grup kalkar. */
export function removeBand(root: FrxNode, bandId: string): FrxNode {
  const band = find(root, bandId);
  const parent = parentOf(root, bandId);
  if (!band || !parent) return root;
  const kept = band.tag === 'GroupHeaderBand'
    ? band.children.filter((child) => child.tag === 'DataBand' || child.tag === 'GroupHeaderBand') : [];
  const next = update(root, parent.id, (item) => ({
    ...item, children: item.children.flatMap((child) => (child.id === bandId ? kept : [child])),
  }));
  return dropBrokenTotals(next);
}

/** Bandı silinen toplamlar FastReport'ta hataya yol açacağı için onlarla birlikte kalkar. */
function dropBrokenTotals(root: FrxNode): FrxNode {
  const names = new Set(walk(root).filter(isBand).map((band) => band.attrs.Name));
  const broken = totalsOf(root).filter((total) =>
    [total.attrs.Evaluator, total.attrs.PrintOn].some((name) => name && !names.has(name)));
  return broken.reduce((tree, total) => removeTotal(tree, total.id), root);
}

/** Bandın adını değiştirirken ona ad ile bağlı toplamları da günceller. */
export function rename(root: FrxNode, id: string, name: string): FrxNode {
  const old = find(root, id)?.attrs.Name;
  const next = setAttrs(root, id, { Name: name });
  return totalsOf(next).reduce((tree, total) => setAttrs(tree, total.id, {
    ...(total.attrs.Evaluator === old && { Evaluator: name }),
    ...(total.attrs.PrintOn === old && { PrintOn: name }),
  }), next);
}

// ---------------------------------------------------------------- toplamlar

export const totalsOf = (root: FrxNode) =>
  root.children.filter((item) => item.tag === 'Dictionary').flatMap((item) => item.children.filter((child) => child.tag === 'Total'));

export function addTotal(root: FrxNode, attrs: Record<string, string>): FrxNode {
  const dictionary = root.children.find((item) => item.tag === 'Dictionary');
  const total = node('Total', attrs);
  return dictionary
    ? append(root, dictionary.id, total)
    : { ...root, children: [node('Dictionary', {}, [total]), ...root.children] };
}

/** Toplamı ve onu gösteren metinleri kaldırır; aksi halde şablon sunucuda reddedilir. */
export function removeTotal(root: FrxNode, id: string): FrxNode {
  const token = `[${find(root, id)?.attrs.Name}]`;
  const next = remove(root, new Set([id]));
  return walk(next).filter((item) => item.attrs.Text?.includes(token))
    .reduce((tree, item) => setAttrs(tree, item.id, { Text: dropTokens(item.attrs.Text, token) }), next);
}

/** Açılan köşeli parantezin kapandığı yer; iç içe parantezler ve tırnaklı metin gözetilir. Yoksa -1. */
export function endOfToken(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (text[i] === '[') depth++;
    else if (text[i] === ']' && --depth === 0) return i;
  }
  return -1;
}

/** Aranan alanı içeren ifadeleri bütünüyle çıkarır; hesaplamanın yarısı kalmaz. */
function dropTokens(text: string, token: string): string {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const end = text[i] === '[' ? endOfToken(text, i) : -1;
    if (end < 0) { result += text[i]; continue; }
    const part = text.slice(i, end + 1);
    if (!part.includes(token)) result += part;
    i = end;
  }
  return result;
}

// ---------------------------------------------------------------- hazır yapılar

export function emptyReport(title = 'Yeni Rapor'): FrxNode {
  const root = node('Report', { ScriptLanguage: 'CSharp' }, [node('Dictionary'), node('ReportPage', { Name: 'Page1' })]);
  const page = root.children[1];
  const band = createBand(root, page, 'ReportTitleBand', 45.36);
  band.children = [node('TextObject', {
    Name: 'Title', Left: '0', Top: '7.56', Width: band.attrs.Width, Height: '30.24',
    Text: title, HorzAlign: 'Center', VertAlign: 'Center', Font: 'Arial, 16pt, style=Bold',
  })];
  return append(root, page.id, band);
}

/** Seçilen kaynağın bütün alanları için başlık satırı ve veri bandı kurar. */
export function addDataTable(root: FrxNode, page: FrxNode, source: ReportDataSource): FrxNode {
  const width = pageSize(page).contentWidth / source.fields.length;
  const cells = (tree: FrxNode, text: (field: ReportField) => string, extra: Record<string, string>) => {
    const items: FrxNode[] = [];
    source.fields.forEach((field, index) => {
      items.push(node('TextObject', {
        Name: uniqueName({ ...tree, children: [...tree.children, ...items] }, 'Text'),
        Left: fmt(index * width), Top: '0', Width: fmt(width), Height: '22.68', Text: text(field),
        'Border.Lines': 'All', 'Border.Color': 'LightGray', VertAlign: 'Center',
        ...(field.type === 'Decimal' || field.type === 'Int32' ? { HorzAlign: 'Right' } : {}), ...extra,
      }));
    });
    return items;
  };
  const header = createBand(root, page, 'DataHeaderBand', 22.68, { RepeatOnEveryPage: 'true' });
  header.children = cells(root, (field) => field.label, { Font: 'Arial, 9pt, style=Bold', 'Fill.Color': 'WhiteSmoke' });
  const data = createBand(root, page, 'DataBand', 22.68, { DataSource: source.name });
  data.children = [header];
  const next = append(root, page.id, data);
  const items = cells(next, (field) => `[${source.name}.${field.name}]`, { Font: 'Arial, 9pt' })
    .map((item, index) => ({ ...item, attrs: { ...item.attrs, ...defaultFormat(source.fields[index].type) } }));
  return append(next, data.id, ...items);
}

export function defaultFormat(type: ReportFieldType): Record<string, string> {
  if (type === 'Decimal') return FORMATS.number;
  if (type === 'DateTime') return FORMATS.date;
  return {};
}

export const FORMATS: Record<string, Record<string, string>> = {
  none: {},
  number: {
    Format: 'Number', 'Format.UseLocale': 'false', 'Format.DecimalDigits': '2', 'Format.DecimalSeparator': ',',
    'Format.GroupSeparator': '.', 'Format.NegativePattern': '1',
  },
  currency: {
    Format: 'Currency', 'Format.UseLocale': 'false', 'Format.DecimalDigits': '2', 'Format.DecimalSeparator': ',',
    'Format.GroupSeparator': '.', 'Format.CurrencySymbol': '₺', 'Format.PositivePattern': '3', 'Format.NegativePattern': '8',
  },
  date: { Format: 'Date', 'Format.Format': 'dd.MM.yyyy' },
  time: { Format: 'Time', 'Format.Format': 'HH:mm' },
};

/** FastReport gruplarken satır sırasını korumaz; sıralama yoksa kaynağın ilk uygun alanına göre sıralanır. */
export function groupSorted(root: FrxNode, page: FrxNode, band: FrxNode, field: string, schema: ReportSchema): FrxNode {
  const source = schema.dataSources.find((item) => item.name === band.attrs.DataSource);
  const first = source?.fields.map((item) => `${source.name}.${item.name}`).find((path) => path !== field);
  const sorted = !first || band.children.some((child) => child.tag === 'Sort') ? root
    : append(root, band.id, node('Sort', {}, [node('Sort', { Expression: `[${first}]` })]));
  return groupDataBand(sorted, page, band.id, field);
}

/** FastReport'taki barkod adları; sunucudaki TemplateSanitizer listesiyle aynı olmalıdır. Değer, eklenince görünen örnek içeriktir. */
export const BARCODES: Record<string, string> = {
  'QR Code': '123456', Datamatrix: '123456', Code128: '123456', Code39: '123456', EAN13: '869012345678', EAN8: '1234567',
};
export const isSquareBarcode = (item: FrxNode) => item.tag === 'BarcodeObject' && /^(QR Code|Datamatrix)$/.test(item.attrs.Barcode ?? '');

/** Tür değişince o türe uygun ayarlar; önceki türün ayarları temizlenir. */
export function barcodeAttrs(type: string, item?: FrxNode): Record<string, string | undefined> {
  const square = type === 'QR Code' || type === 'Datamatrix';
  const text = item?.attrs.Text;
  const reshape = !item || isSquareBarcode(item) !== square;
  return {
    ...Object.fromEntries(Object.keys(item?.attrs ?? {}).filter((name) => name.startsWith('Barcode.') && name !== 'Barcode.Color').map((name) => [name, undefined])),
    Barcode: type, AutoSize: 'false', AllowExpressions: 'true',
    Text: !text || Object.values(BARCODES).includes(text) ? BARCODES[type] : text,
    ...(reshape && (square ? { Width: '94.5', Height: '94.5' } : { Width: '189', Height: '56.7' })),
    ShowText: square ? 'false' : undefined,
    ...(type === 'QR Code' && { 'Barcode.ErrorCorrection': 'M' }),
    ...(type === 'Code39' && { 'Barcode.CalcCheckSum': 'false' }),
    // Yazı barkodla birlikte büyütüldüğü için varsayılan 8 punto çizgilere yer bırakmaz.
    ...(!square && { 'Barcode.Font': 'Arial, 5pt' }),
  };
}

export const newBarcode = (name: string, type: string) => node('BarcodeObject', {
  Name: name, ...Object.fromEntries(Object.entries(barcodeAttrs(type)).filter((entry): entry is [string, string] => entry[1] !== undefined)),
});

// ---------------------------------------------------------------- tablo

type Span = 'ColSpan' | 'RowSpan';
const spanOf = (cell: FrxNode, name: Span) => Math.max(1, num(cell, name, 1));
const withSpan = (cell: FrxNode, name: Span, value: number): FrxNode => {
  const { [name]: _, ...attrs } = cell.attrs;
  return { ...cell, attrs: value > 1 ? { ...attrs, [name]: String(value) } : attrs };
};

/** Birleştirilmiş hücrenin altında kalanlar dosyada durur ama basılmaz; `covered` onların kimlikleridir. */
export function tableGrid(table: FrxNode) {
  const columns = table.children.filter((child) => child.tag === 'TableColumn');
  const rows = table.children.filter((child) => child.tag === 'TableRow');
  const cells = rows.map((row) => {
    const own = row.children.filter((child) => child.tag === 'TableCell');
    return columns.map((_, x) => own[x] ?? node('TableCell', {}));
  });
  const covered = new Set<string>();
  cells.forEach((line, y) => line.forEach((cell, x) => {
    if (covered.has(cell.id)) return;
    for (let dy = 0; dy < spanOf(cell, 'RowSpan'); dy += 1) {
      for (let dx = 0; dx < spanOf(cell, 'ColSpan'); dx += 1) {
        const other = cells[y + dy]?.[x + dx];
        if (other && other !== cell) covered.add(other.id);
      }
    }
  }));
  return { columns, rows, cells, covered };
}

/** İki hücre arasındaki dikdörtgenin görünen hücreleri; `from` başta. Alan, değdiği birleşik hücreleri bütünüyle içerir. */
export function cellRange(table: FrxNode, from: string, to: string): string[] {
  const { cells, covered } = tableGrid(table);
  const visible = cells.flatMap((line, y) => line.map((cell, x) => ({
    id: cell.id, x, y, right: x + spanOf(cell, 'ColSpan') - 1, bottom: y + spanOf(cell, 'RowSpan') - 1,
  }))).filter((cell) => !covered.has(cell.id));
  const ends = visible.filter((cell) => cell.id === from || cell.id === to);
  if (!ends.some((cell) => cell.id === from)) return [to];
  const box = { x: Infinity, y: Infinity, right: 0, bottom: 0 };
  let inside = ends;
  for (let count = 0; count !== inside.length;) {
    count = inside.length;
    for (const cell of inside) {
      box.x = Math.min(box.x, cell.x); box.y = Math.min(box.y, cell.y);
      box.right = Math.max(box.right, cell.right); box.bottom = Math.max(box.bottom, cell.bottom);
    }
    inside = visible.filter((cell) => cell.x <= box.right && cell.right >= box.x && cell.y <= box.bottom && cell.bottom >= box.y);
  }
  return [from, ...inside.map((cell) => cell.id).filter((id) => id !== from)];
}

/** `ids`, cellRange sonucudur. Yazılar sol üst hücrede toplanır; döndürülen `id` o hücrenindir. */
export function mergeCells(root: FrxNode, table: FrxNode, ids: string[]): { root: FrxNode; id: string } {
  const { cells } = tableGrid(table);
  const picked = cells.flatMap((line, y) => line.map((cell, x) => ({ cell, x, y }))).filter(({ cell }) => ids.includes(cell.id));
  const [first] = picked;
  const right = Math.max(...picked.map(({ cell, x }) => x + spanOf(cell, 'ColSpan')));
  const bottom = Math.max(...picked.map(({ cell, y }) => y + spanOf(cell, 'RowSpan')));
  const text = picked.map(({ cell }) => cell.attrs.Text).filter(Boolean).join(' ');
  const next = picked.reduce((tree, { cell }) => setAttrs(tree, cell.id, cell === first.cell
    ? { Text: text, ColSpan: right - first.x > 1 ? String(right - first.x) : undefined, RowSpan: bottom - first.y > 1 ? String(bottom - first.y) : undefined }
    : { Text: '', ColSpan: undefined, RowSpan: undefined }), root);
  return { root: next, id: first.cell.id };
}

const transpose = (cells: FrxNode[][]) => (cells[0] ?? []).map((_, x) => cells.map((line) => line[x]));

/** Seçili hücrenin yanına satır/sütun ekler ya da onunkini siler; birleşik hücreler genişler veya daralır. */
export function changeTable(root: FrxNode, table: FrxNode, cellId: string, action: 'add' | 'remove', what: 'column' | 'row'): FrxNode {
  const { columns, rows, cells, covered } = tableGrid(table);
  const span: Span = what === 'column' ? 'ColSpan' : 'RowSpan';
  const lines = what === 'column' ? cells : transpose(cells);
  const line = lines.find((items) => items.some((cell) => cell.id === cellId))!;
  const start = line.findIndex((cell) => cell.id === cellId);
  const at = action === 'add' ? start + spanOf(line[start], span) - 1 : start;
  const size = (cell: FrxNode) => (covered.has(cell.id) ? 1 : spanOf(cell, span));
  const blank = ({ attrs: { ColSpan: _, RowSpan: __, ...attrs } }: FrxNode) => node('TableCell', { ...attrs, Text: '' });

  const changed = lines.map((items) => items.flatMap((cell, index) => {
    const end = index + size(cell) - 1;
    if (action === 'add') {
      const grown = index <= at && end > at ? withSpan(cell, span, size(cell) + 1) : cell;
      return index === at ? [grown, blank(cell)] : [grown];
    }
    if (index === at) return [];
    // Silinen sütunda başlayan birleşik hücre bir sonrakine taşınır.
    if (index === at + 1 && size(items[at]) > 1) return [withSpan(items[at], span, size(items[at]) - 1)];
    return index < at && end >= at ? [withSpan(cell, span, size(cell) - 1)] : [cell];
  }));

  const splice = (items: FrxNode[], tag: string) => items.flatMap((item, index) => {
    if (index !== at) return [item];
    return action === 'add' ? [item, node(tag, { ...item.attrs })] : [];
  });
  const nextColumns = what === 'column' ? splice(columns, 'TableColumn') : columns;
  const nextRows = what === 'row' ? splice(rows, 'TableRow') : rows;
  const grid = what === 'column' ? changed : transpose(changed);
  const total = (items: FrxNode[], name: string, fallback: number) => fmt(items.reduce((sum, item) => sum + num(item, name, fallback), 0));
  // FastReport adları benzersiz ister; hepsi baştan adlandırılır.
  const prefix = table.attrs.Name;
  const named = (item: FrxNode, name: string, children = item.children): FrxNode => ({ ...item, attrs: { ...item.attrs, Name: name }, children });
  return update(root, table.id, (item) => ({
    ...item,
    attrs: { ...item.attrs, Width: total(nextColumns, 'Width', 66.15), Height: total(nextRows, 'Height', 18.9) },
    children: [
      ...item.children.filter((child) => child.tag !== 'TableColumn' && child.tag !== 'TableRow'),
      ...nextColumns.map((column, x) => named(column, `${prefix}_C${x + 1}`)),
      ...nextRows.map((row, y) => named(row, `${prefix}_R${y + 1}`, grid[y].map((cell, x) => named(cell, `${prefix}_${y + 1}_${x + 1}`)))),
    ],
  }));
}

/** Sütun genişliğini ya da satır yüksekliğini değiştirir; tablonun kendi boyutu da güncellenir. */
export function resizeLine(root: FrxNode, table: FrxNode, lineId: string, size: number): FrxNode {
  return update(root, table.id, (item) => {
    const children = item.children.map((child) => (child.id === lineId
      ? { ...child, attrs: { ...child.attrs, [child.tag === 'TableColumn' ? 'Width' : 'Height']: fmt(Math.max(MM, size)) } } : child));
    const total = (tag: string, name: string, fallback: number) =>
      fmt(children.filter((child) => child.tag === tag).reduce((sum, child) => sum + num(child, name, fallback), 0));
    return { ...item, children, attrs: { ...item.attrs, Width: total('TableColumn', 'Width', 66.15), Height: total('TableRow', 'Height', 18.9) } };
  });
}

// ---------------------------------------------------------------- yerleştirme

/** Bantta başka nesneye binmeyen ilk yer; `left` verilirse yalnızca o hizada aranır. */
export function freeSpot(band: FrxNode, width: number, height: number, contentWidth: number, left?: number): { left: number; top: number } {
  const boxes = band.children.filter(isObject).map((item) => {
    const x = num(item, 'Left'); const y = num(item, 'Top');
    return { x, y, right: x + num(item, 'Width', 100), bottom: y + num(item, 'Height', 18.9) };
  });
  const ascending = (a: number, b: number) => a - b;
  const lefts = left === undefined ? [0, ...boxes.map((box) => box.right + 2 * MM)].sort(ascending) : [left];
  for (const top of [0, ...boxes.map((box) => box.bottom)].sort(ascending)) {
    for (const x of lefts) {
      const fits = x === lefts[0] || x + width <= contentWidth;
      if (fits && !boxes.some((box) => x < box.right && x + width > box.x && top < box.bottom && top + height > box.y)) return { left: x, top };
    }
  }
  return { left: lefts[0], top: Math.max(0, ...boxes.map((box) => box.bottom)) };
}

/** Nesneleri bandın içinde en öne ya da en arkaya alır (sonraki, öncekinin üstüne basılır). */
export function reorder(root: FrxNode, ids: string[], where: 'front' | 'back'): FrxNode {
  const change = (item: FrxNode): FrxNode => {
    const children = item.children.map(change);
    const moved = children.filter((child) => ids.includes(child.id));
    if (!moved.length) return { ...item, children };
    const rest = children.filter((child) => !ids.includes(child.id));
    return { ...item, children: where === 'front' ? [...rest, ...moved] : [...moved, ...rest] };
  };
  return change(root);
}

// ---------------------------------------------------------------- grafik

export const CHART_TYPES = ['Column', 'Bar', 'Line', 'Pie'] as const;

/** Kaynağa uygun ilk kategori ve değer; sayı alanı yoksa kayıtlar sayılır. */
export function chartData(source: ReportDataSource): Record<string, string | undefined> {
  const value = source.fields.find((field) => field.type === 'Decimal') ?? source.fields.find((field) => field.type === 'Int32');
  // İlk metin alanı çoğunlukla her satırda farklı bir numaradır; varsa sonraki seçilir.
  const names = source.fields.filter((field) => field.type === 'String');
  const category = names[1] ?? names[0] ?? source.fields[0];
  return {
    DataSource: source.name, Category: `[${source.name}.${category.name}]`,
    Value: value && `[${source.name}.${value.name}]`, Aggregate: value ? undefined : 'Count',
  };
}

export function newChart(name: string, schema: ReportSchema): FrxNode {
  const source = schema.dataSources.find((item) => item.fields.some((field) => field.type === 'Decimal' || field.type === 'Int32')) ?? schema.dataSources[0];
  const data = source ? chartData(source) : {};
  return node('ChartObject', {
    Name: name, Width: '378', Height: '226.8', ChartType: 'Column',
    ...Object.fromEntries(Object.entries(data).filter((entry): entry is [string, string] => entry[1] !== undefined)),
  });
}

// ---------------------------------------------------------------- koşullu renk

/** Metnin koşullu renk kuralları; her biri FastReport'un Condition öğesinin öznitelikleridir. */
export const highlightsOf = (item: FrxNode): Record<string, string>[] =>
  item.children.filter((child) => child.tag === 'Highlight').flatMap((child) => child.children.map((rule) => rule.attrs));

export function setHighlights(root: FrxNode, id: string, rules: Record<string, string>[]): FrxNode {
  return update(root, id, (item) => ({
    ...item,
    children: [
      ...item.children.filter((child) => child.tag !== 'Highlight'),
      ...(rules.length ? [node('Highlight', {}, rules.map((rule) => node('Condition', rule)))] : []),
    ],
  }));
}
