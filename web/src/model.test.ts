import { describe, expect, it } from 'vitest';
import {
  BARCODES, imageFields, textSchema, addDataTable, addTotal, append, barcodeAttrs, cellRange, changeTable, cloneInto, emptyReport, endOfToken, find, freeSpot, groupDataBand, mergeCells, newBarcode, orderedBands, pagesOf, parseFrx, removeBand, setAttrs,
  highlightsOf, newChart, rename, removeTotal, reorder, resizeLine, serializeFrx, setHighlights, setPage, tableGrid, totalsOf, walk, type FrxNode, type ReportDataSource,
} from './model';
import { unwrap, wrap } from './Expression';
import { cssColor, formatFont, parseFont } from './style';

const source: ReportDataSource = {
  name: 'Orders', label: 'Siparişler',
  fields: [{ name: 'Customer', label: 'Müşteri', type: 'String' }, { name: 'Total', label: 'Tutar', type: 'Decimal' }],
};
const strip = (item: FrxNode): unknown => ({ ...item, id: 0, children: item.children.map(strip) });
const withData = () => {
  const root = emptyReport();
  return addDataTable(root, pagesOf(root)[0], source);
};
const byTag = (root: FrxNode, tag: string) => walk(root).find((item) => item.tag === tag)!;

it('resim alanları metin alanlarından ayrılır', () => {
  const logo = { name: 'Logo', label: 'Firma Logosu', type: 'Image' as const };
  const schema = { name: 'App', dataSources: [{ ...source, fields: [...source.fields, logo] }, { name: 'Images', label: 'Resimler', fields: [logo] }] };
  expect(textSchema(schema).dataSources).toEqual([source]);
  expect(imageFields(schema).map((field) => field.value)).toEqual(['Orders.Logo', 'Images.Logo']);
});

describe('okuma ve yazma', () => {
  it('tanınmayan öğe, öznitelik, script ve satır sonlarını korur', () => {
    const xml = `<?xml version="1.0"?><Report ScriptLanguage="CSharp" Unknown.Attr="x">
      <ScriptText>if (a &lt; b &amp;&amp; c) { }</ScriptText>
      <ReportPage Name="Page1"><DataBand Name="D"><MatrixObject Name="M" Foo="1"><Inner Bar="ş"/></MatrixObject>
      <TextObject Name="T" Text="a&#13;&#10;b &amp; &quot;c&quot; &lt;d&gt;"/><Sort><Sort Expression="[Orders.Total]"/></Sort></DataBand></ReportPage></Report>`;
    const first = parseFrx(xml);
    expect(byTag(first, 'TextObject').attrs.Text).toBe('a\r\nb & "c" <d>');
    expect(byTag(first, 'ScriptText').text).toBe('if (a < b && c) { }');
    expect(strip(parseFrx(serializeFrx(first)))).toEqual(strip(first));
  });

  it('bozuk veya farklı XML dosyasını reddeder', () => {
    expect(() => parseFrx('<Report')).toThrow();
    expect(() => parseFrx('<html/>')).toThrow();
  });
});

describe('bantlar', () => {
  it('basım sırasına dizer', () => {
    const root = parseFrx(`<Report><ReportPage Name="P"><PageFooterBand Name="PF"/><GroupHeaderBand Name="GH"><GroupFooterBand Name="GF"/>
      <DataBand Name="D"><DataFooterBand Name="DF"/><DataHeaderBand Name="DH"/></DataBand></GroupHeaderBand><ReportTitleBand Name="RT"/></ReportPage></Report>`);
    expect(orderedBands(pagesOf(root)[0]).map(({ band }) => band.attrs.Name)).toEqual(['RT', 'GH', 'DH', 'D', 'DF', 'GF', 'PF']);
  });

  it('gruplar; grup silinince veri kalır, gruba bağlı toplam kalkar', () => {
    let root = withData();
    root = groupDataBand(root, pagesOf(root)[0], byTag(root, 'DataBand').id, 'Orders.Customer');
    const footer = byTag(root, 'GroupFooterBand').attrs.Name;
    root = addTotal(root, { Name: 'Sum1', Expression: '[Orders.Total]', Evaluator: byTag(root, 'DataBand').attrs.Name, PrintOn: footer });
    root = rename(root, byTag(root, 'GroupFooterBand').id, 'Alt');
    expect(totalsOf(root)[0].attrs.PrintOn).toBe('Alt');
    root = removeBand(root, byTag(root, 'GroupHeaderBand').id);
    expect(byTag(root, 'DataBand')).toBeDefined();
    expect(byTag(root, 'GroupFooterBand')).toBeUndefined();
    expect(totalsOf(root)).toHaveLength(0);
  });

  it('sayfa yatay olunca genişliği uyarlar', () => {
    const root = withData();
    const next = setPage(root, pagesOf(root)[0].id, { Landscape: 'true', PaperWidth: '297', PaperHeight: '210' });
    expect(byTag(next, 'DataBand').attrs.Width).toBe('1047.06');
  });
});

it('adlar benzersiz kalır', () => {
  const root = withData();
  const names = walk(root).map((item) => item.attrs.Name).filter(Boolean);
  expect(new Set(names).size).toBe(names.length);
  const copy = cloneInto(root, byTag(root, 'DataBand'));
  expect(walk(copy).some((item) => names.includes(item.attrs.Name) || find(root, item.id))).toBe(false);
});

it('font ve renk çevirir', () => {
  const text = 'Times New Roman, 9.5pt, style=Bold, Italic';
  expect(formatFont(parseFont(text))).toBe(text);
  expect(cssColor('128, 255, 0, 0', '')).toBe(`rgba(255,0,0,${128 / 255})`);
  expect(cssColor('WhiteSmoke', '')).toBe('WhiteSmoke');
});

describe('barkod', () => {
  it.each(Object.keys(BARCODES))('%s eklenip yazılabilir, tür değişince veri alanı korunur', (type) => {
    const root = emptyReport();
    const barcode = newBarcode('B1', type);
    const added = append(root, orderedBands(pagesOf(root)[0])[0].band.id, barcode);
    expect(byTag(parseFrx(serializeFrx(added)), 'BarcodeObject').attrs).toEqual(barcode.attrs);

    const bound = setAttrs(added, barcode.id, { Text: '[Orders.Customer]' });
    const qr = byTag(setAttrs(bound, barcode.id, barcodeAttrs('QR Code', find(bound, barcode.id))), 'BarcodeObject').attrs;
    expect(qr).toMatchObject({ Barcode: 'QR Code', Text: '[Orders.Customer]', Width: '94.5', Height: '94.5' });
    expect(qr).not.toHaveProperty(['Barcode.CalcCheckSum']);
  });
});

describe('hücre birleştirme', () => {
  // a b c / d e f / g h i
  const build = () => {
    const rows = ['abc', 'def', 'ghi'].map((line, y) => `<TableRow Name="T_R${y + 1}">${[...line].map((text, x) => `<TableCell Name="T_${y + 1}_${x + 1}" Text="${text}"/>`).join('')}</TableRow>`);
    return parseFrx(`<Report><ReportPage Name="P"><DataBand Name="D"><TableObject Name="T">${[1, 2, 3].map((x) => `<TableColumn Name="T_C${x}" Width="50"/>`).join('')}${rows.join('')}</TableObject></DataBand></ReportPage></Report>`);
  };
  const table = (root: FrxNode) => byTag(root, 'TableObject');
  const cell = (root: FrxNode, text: string) => walk(root).find((item) => item.tag === 'TableCell' && item.attrs.Text === text)!.id;
  /** Görünen hücreler: yazı@sütun,satır genişlik x yükseklik */
  const view = (root: FrxNode) => {
    const { cells, covered } = tableGrid(table(root));
    return cells.flatMap((line, y) => line.map((item, x) => (covered.has(item.id) ? '' : `${item.attrs.Text}@${x},${y} ${item.attrs.ColSpan ?? 1}x${item.attrs.RowSpan ?? 1}`))).filter(Boolean);
  };
  const merge = (root: FrxNode, from: string, to: string) => mergeCells(root, table(root), cellRange(table(root), cell(root, from), cell(root, to))).root;
  const change = (root: FrxNode, text: string, action: 'add' | 'remove', what: 'column' | 'row') => changeTable(root, table(root), cell(root, text), action, what);
  /** Tablo tam kaplanmalı, adlar benzersiz olmalı. */
  const check = (root: FrxNode, columns: number, rows: number) => {
    const area = view(root).reduce((sum, item) => { const [w, h] = item.split(' ').at(-1)!.split('x').map(Number); return sum + w * h; }, 0);
    expect(area).toBe(columns * rows);
    const names = walk(table(root)).map((item) => item.attrs.Name);
    expect(new Set(names).size).toBe(names.length);
  };

  it('ters yönde seçilen alanı birleştirir, yazıları sol üstte toplar', () => {
    const root = merge(build(), 'e', 'a');
    expect(view(root)).toEqual(['a b d e@0,0 2x2', 'c@2,0 1x1', 'f@2,1 1x1', 'g@0,2 1x1', 'h@1,2 1x1', 'i@2,2 1x1']);
  });

  it('seçim değdiği birleşik hücreyi bütünüyle içerir', () => {
    const root = merge(build(), 'b', 'e');
    expect(cellRange(table(root), cell(root, 'd'), cell(root, 'f'))).toHaveLength(5);
    expect(view(merge(root, 'd', 'f'))[0]).toBe('a b e c d f@0,0 3x2');
  });

  it('satır ve sütun ekleyince birleşik hücre genişler', () => {
    const root = merge(build(), 'a', 'e');
    const column = change(root, 'g', 'add', 'column');
    expect(view(column)[0]).toBe('a b d e@0,0 3x2');
    check(column, 4, 3);
    const row = change(root, 'c', 'add', 'row');
    expect(view(row)[0]).toBe('a b d e@0,0 2x3');
    check(row, 3, 4);
  });

  it('birleşik hücreden sonra eklenen satır ve sütun onu değiştirmez', () => {
    const root = merge(build(), 'a', 'e');
    for (const what of ['column', 'row'] as const) {
      const next = change(root, 'a b d e', 'add', what);
      expect(view(next)[0]).toBe('a b d e@0,0 2x2');
      check(next, what === 'column' ? 4 : 3, what === 'row' ? 4 : 3);
    }
  });

  it('satır ve sütun silinince birleşik hücre daralır, içeriği kaybolmaz', () => {
    const root = merge(build(), 'a', 'e');
    for (const [text, what, size] of [['g', 'column', '1x2'], ['h', 'column', '1x2'], ['c', 'row', '2x1'], ['f', 'row', '2x1']] as const) {
      const next = change(root, text, 'remove', what);
      expect(view(next)[0]).toBe(`a b d e@0,0 ${size}`);
      check(next, what === 'column' ? 2 : 3, what === 'row' ? 2 : 3);
    }
  });
});

describe('yerleştirme', () => {
  const root = parseFrx(`<Report><ReportPage Name="P"><DataBand Name="D"><TextObject Name="A" Left="0" Top="0" Width="100" Height="20"/>
    <TextObject Name="B" Left="300" Top="0" Width="100" Height="20"/></DataBand></ReportPage></Report>`);
  const band = byTag(root, 'DataBand');

  it('yeni nesne boş yere konur', () => {
    expect(freeSpot(band, 100, 20, 400)).toEqual({ left: 107.56, top: 0 });
    expect(freeSpot(band, 250, 20, 400)).toEqual({ left: 0, top: 20 });
    expect(freeSpot(band, 100, 20, 400, 300)).toEqual({ left: 300, top: 20 });
  });

  it('öne ve arkaya alır', () => {
    const [a] = band.children;
    expect(byTag(reorder(root, [a.id], 'front'), 'DataBand').children.map((item) => item.attrs.Name)).toEqual(['B', 'A']);
    expect(reorder(reorder(root, [a.id], 'front'), [a.id], 'back')).toEqual(root);
  });

  it('sütun genişleyince tablo da genişler', () => {
    const tree = parseFrx('<Report><ReportPage Name="P"><DataBand Name="D"><TableObject Name="T" Width="100"><TableColumn Name="C1" Width="50"/><TableColumn Name="C2" Width="50"/><TableRow Name="R" Height="20"/></TableObject></DataBand></ReportPage></Report>');
    const table = byTag(tree, 'TableObject');
    expect(byTag(resizeLine(tree, table, table.children[0].id, 80), 'TableObject').attrs).toMatchObject({ Width: '130', Height: '20' });
  });
});

describe('ifadeler ve grafik', () => {
  it('ifadenin sonunu iç içe parantez ve tırnakla bulur', () => {
    const text = 'a [IIf([A.B] > 1, "]", "x")] b';
    expect(text.slice(2, endOfToken(text, 2) + 1)).toBe('[IIf([A.B] > 1, "]", "x")]');
    expect(endOfToken('[A.B', 0)).toBe(-1);
  });

  it('metindeki ifade açılıp geri yazılır', () => {
    for (const text of ['[A.B]', '[[A.B] * 2]', '[[A.B] + [A.C]]', '[1 + 2]', '[Row#]', '[Round([A.B], 2)]']) expect(wrap(unwrap(text)!)).toBe(text);
    expect(unwrap('[A.B] TL')).toBeUndefined();
    expect(unwrap('[A.B] / [A.C]')).toBeUndefined();
  });

  it('silinen toplamı kullanan hesaplama bütünüyle kalkar', () => {
    const root = parseFrx('<Report><Dictionary><Total Name="T1" Evaluator="D"/></Dictionary><ReportPage Name="P"><DataBand Name="D"><TextObject Name="X" Text="KDV [[T1] * 0.2] / [T1] / [A.B]"/></DataBand></ReportPage></Report>');
    expect(byTag(removeTotal(root, byTag(root, 'Total').id), 'TextObject').attrs.Text).toBe('KDV  /  / [A.B]');
  });

  it('yeni grafik kaynağın alanlarıyla gelir', () => {
    const { attrs } = newChart('Chart1', { name: 'App', dataSources: [{ name: 'O', label: 'O', fields: [{ name: 'No', label: '', type: 'String' }, { name: 'Who', label: '', type: 'String' }, { name: 'Sum', label: '', type: 'Decimal' }] }] });
    expect(attrs).toMatchObject({ DataSource: 'O', Category: '[O.Who]', Value: '[O.Sum]' });
    expect(Object.values(attrs)).not.toContain(undefined);
  });
});

it('koşullu renkler yazılır, kopyalanır ve kaldırılır', () => {
  const root = parseFrx('<Report><ReportPage Name="P"><DataBand Name="D"><TextObject Name="Text1" Text="a"/></DataBand></ReportPage></Report>');
  const { id } = byTag(root, 'TextObject');
  const rules = [{ Expression: '[A.B] < 0', 'TextFill.Color': 'Red' }];
  const colored = setHighlights(root, id, rules);
  expect(serializeFrx(colored)).toContain('<Condition Expression="[A.B] &lt; 0" TextFill.Color="Red"/>');
  expect(highlightsOf(cloneInto(colored, byTag(colored, 'TextObject')))).toEqual(rules);
  expect(setHighlights(colored, id, [])).toEqual(root);
});
