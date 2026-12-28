import { describe, expect, it } from 'vitest';
import {
  BARCODES, addDataTable, addTotal, append, barcodeAttrs, cloneInto, emptyReport, find, groupDataBand, newBarcode, orderedBands, pagesOf, parseFrx, removeBand, setAttrs,
  rename, serializeFrx, setPage, totalsOf, walk, type FrxNode, type ReportDataSource,
} from './model';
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
