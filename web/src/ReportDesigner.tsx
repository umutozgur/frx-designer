import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ExpressionDialog, ValueField, wrap } from './Expression';
import { Canvas, DRAG_TYPE, bandKind, type Move } from './Canvas';
import { Icon, type IconName } from './icons';
import { tr, type Messages } from './messages';
import {
  MM, addDataTable, addTotal, append, cloneInto, createBand, defaultFormat, emptyReport, find, fmt, freeSpot, groupSorted, imageFields, isBand, isObject, isSquareBarcode, newBarcode, newChart, node, num,
  orderedBands, pageSize, pagesOf, parentOf, parseFrx, remove, removeBand, removeTotal, reorder, resizeLine, serializeFrx, setAttrs, textSchema, totalsOf,
  uniqueName, update, type FrxNode, type ReportSchema,
} from './model';
import { Commit, Field, Properties } from './Properties';
import { formatFont, fromHex, parseFont, toHex } from './style';

export interface ReportDesignerProps {
  /** Açılacak .frx içeriği; boşsa yeni rapor başlatılır. Değiştiğinde tasarımcı yeniden yüklenir. */
  template?: string;
  schema: ReportSchema;
  onSave: (template: string) => Promise<void> | void;
  /** Kaydedilmemiş şablondan PDF üretir (sunucudaki ReportRenderer). */
  onPreview?: (template: string) => Promise<Blob>;
  onDirtyChange?: (dirty: boolean) => void;
  fonts?: string[];
  messages?: Partial<Messages>;
  /** İndirilen .frx ve PDF dosyalarının uzantısız adı. */
  fileName?: string;
}

interface History { past: FrxNode[]; root: FrxNode; future: FrxNode[]; saved: FrxNode }

const TOOLS = ['text', 'line', 'shape', 'picture', 'table', 'chart', 'barcode', 'qr', 'calc'] as const;
const SINGLE_BANDS = ['ReportTitleBand', 'PageHeaderBand', 'ColumnHeaderBand', 'ColumnFooterBand', 'ReportSummaryBand', 'PageFooterBand', 'OverlayBand'];
const RIBBON_BANDS = ['ReportTitleBand', 'PageHeaderBand', 'DataHeaderBand', 'DataBand', 'ReportSummaryBand', 'PageFooterBand', 'DataFooterBand'] as const;
const SYSTEM = [['Date', 'today'], ['Page#', 'pageNo'], ['TotalPages#', 'pageCount'], ['Row#', 'rowNo']] as const;
const FIELD_ICONS: Partial<Record<string, IconName>> = { Int32: 'number', Decimal: 'number', DateTime: 'date', Image: 'picture' };
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const DEFAULT_FONTS = ['Arial', 'Times New Roman', 'Courier New', 'Verdana', 'Tahoma'];

const load = (template?: string): { root: FrxNode; failed: boolean } => {
  if (!template?.trim()) return { root: emptyReport(), failed: false };
  try {
    const root = parseFrx(template);
    if (pagesOf(root).length > 0) return { root, failed: false };
  } catch { /* aşağıda bildirilir */ }
  return { root: emptyReport(), failed: true };
};
const start = (root: FrxNode): History => ({ past: [], root, future: [], saved: root });

export function ReportDesigner({ template, schema: fullSchema, onSave, onPreview, onDirtyChange, fonts = DEFAULT_FONTS, messages, fileName = 'rapor' }: ReportDesignerProps) {
  const t = useMemo<Messages>(() => ({ ...tr, ...messages }), [messages]);
  const schema = useMemo(() => textSchema(fullSchema), [fullSchema]);
  const images = useMemo(() => imageFields(fullSchema), [fullSchema]);
  const isImage = (payload: string) => images.some((field) => payload === `token:${field.value}`);
  const [history, setHistory] = useState<History>(() => start(load(template).root));
  const [pageIndex, setPageIndex] = useState(0);
  const [selection, setSelection] = useState<string[]>([]);
  const [zoomChoice, setZoom] = useState<number | 'fit'>('fit');
  const [room, setRoom] = useState(0);
  const main = useRef<HTMLElement>(null);
  const [calculation, setCalculation] = useState<{ bandId: string; cellId?: string; left?: number; top?: number }>();
  const [busy, setBusy] = useState<'save' | 'preview'>();
  const [notice, setNotice] = useState<{ text: string; error: boolean } | undefined>(() => (load(template).failed ? { text: t.invalidFile, error: true } : undefined));
  const [previewUrl, setPreviewUrl] = useState<string>();
  const clipboard = useRef<FrxNode[]>([]);
  const loaded = useRef(template);

  const { root } = history;
  const pages = pagesOf(root);
  const page = pages[Math.min(pageIndex, pages.length - 1)];
  const bands = orderedBands(page).map(({ band }) => band);
  const dirty = root !== history.saved;
  const active = selection.filter((id) => find(root, id));
  // 150: bant etiketleri ve kaydırma çubuğu için ayrılan yer.
  const fit = room ? Math.min(1, Math.max(0.4, Math.floor(((room - 150) / (pageSize(page).width * MM)) * 100) / 100)) : 1;
  const zoom = zoomChoice === 'fit' ? fit : zoomChoice;

  const fail = (error: unknown, fallback: string) => setNotice({ text: error instanceof Error && error.message ? error.message : fallback, error: true });

  useEffect(() => {
    if (loaded.current === template) return;
    loaded.current = template;
    const next = load(template);
    setHistory(start(next.root));
    setSelection([]);
    setPageIndex(0);
    setNotice(next.failed ? { text: t.invalidFile, error: true } : undefined);
  }, [template, t]);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(main.current!);
    return () => observer.disconnect();
  }, []);
  // React wheel olayını pasif dinler; tarayıcının kendi yakınlaştırması ancak burada engellenebilir.
  useEffect(() => {
    const element = main.current!;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      setZoom((event.deltaY < 0 ? ZOOMS.find((value) => value > zoom + 0.01) : ZOOMS.filter((value) => value < zoom - 0.01).at(-1)) ?? zoom);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [zoom]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const commit = useCallback((next: FrxNode) => {
    setNotice(undefined);
    setHistory((current) => (next === current.root ? current : { ...current, past: [...current.past.slice(-99), current.root], root: next, future: [] }));
  }, []);
  const undo = () => setHistory((current) => (current.past.length === 0 ? current
    : { ...current, past: current.past.slice(0, -1), root: current.past[current.past.length - 1], future: [current.root, ...current.future] }));
  const redo = () => setHistory((current) => (current.future.length === 0 ? current
    : { ...current, past: [...current.past, current.root], root: current.future[0], future: current.future.slice(1) }));

  // ---------------------------------------------------------------- ekleme

  const targetBand = () => {
    for (let item = active[0] ? find(root, active[0]) : undefined; item; item = parentOf(root, item.id)) if (isBand(item)) return item;
    return bands.find((band) => band.tag === 'DataBand') ?? bands[0];
  };

  const place = (bandId: string, item: FrxNode, left: number, top: number, base = root) => {
    const placed = { ...item, attrs: { ...item.attrs, Left: fmt(left), Top: fmt(top) } };
    let next = append(base, bandId, placed);
    const needed = top + num(placed, 'Height');
    if (num(find(next, bandId)!, 'Height', 37.8) < needed) next = setAttrs(next, bandId, { Height: fmt(needed) });
    commit(next);
    setSelection([placed.id]);
  };

  /** payload: "tool:text" ya da "token:Orders.Total" */
  const createItem = (payload: string): FrxNode => {
    const [kind, value] = [payload.slice(0, payload.indexOf(':')), payload.slice(payload.indexOf(':') + 1)];
    const text = { Width: '151.2', Height: '18.9', Font: 'Arial, 10pt', VertAlign: 'Center' };
    if (isImage(payload)) return node('PictureObject', { Name: uniqueName(root, 'Picture'), Width: '113.4', Height: '56.7', DataColumn: value });
    if (kind === 'token') {
      const field = schema.dataSources.flatMap((source) => source.fields.map((item) => ({ ...item, path: `${source.name}.${item.name}` }))).find((item) => item.path === value);
      return node('TextObject', { Name: uniqueName(root, 'Text'), ...text, Text: `[${value}]`, ...(field && defaultFormat(field.type)) });
    }
    switch (value) {
      case 'line': return node('LineObject', { Name: uniqueName(root, 'Line'), Width: '378', Height: '0' });
      case 'shape': return node('ShapeObject', { Name: uniqueName(root, 'Shape'), Width: '151.2', Height: '37.8' });
      case 'barcode': case 'qr':
        return newBarcode(uniqueName(root, 'Barcode'), value === 'qr' ? 'QR Code' : 'Code128');
      case 'chart': return newChart(uniqueName(root, 'Chart'), schema);
      case 'picture': return node('PictureObject', { Name: uniqueName(root, 'Picture'), Width: '94.5', Height: '56.7' });
      case 'table': {
        const name = uniqueName(root, 'Table');
        const cell = (row: number, column: number) => node('TableCell', { Name: `${name}_${row}_${column}`, Text: '', 'Border.Lines': 'All', Font: 'Arial, 9pt', VertAlign: 'Center' });
        return node('TableObject', { Name: name, Width: '340.2', Height: '56.7' }, [
          ...[1, 2, 3].map((column) => node('TableColumn', { Name: `${name}_C${column}`, Width: '113.4' })),
          ...[1, 2, 3].map((row) => node('TableRow', { Name: `${name}_R${row}`, Height: '18.9' }, [1, 2, 3].map((column) => cell(row, column)))),
        ]);
      }
      default: return node('TextObject', { Name: uniqueName(root, 'Text'), ...text, Text: t.text });
    }
  };

  const addToBand = (payload: string) => {
    const band = targetBand();
    if (payload === 'tool:chart' && (!band || band.tag === 'DataBand')) {
      // Veri bandındaki grafik her satırda yeniden basılırdı; rapor özetine konur.
      const summary = bands.find((item) => item.tag === 'ReportSummaryBand');
      const host = summary ?? createBand(root, page, 'ReportSummaryBand');
      const chart = createItem(payload);
      const spot = freeSpot(host, num(chart, 'Width'), num(chart, 'Height'), pageSize(page).contentWidth);
      place(host.id, chart, spot.left, spot.top, summary ? root : append(root, page.id, host));
      return;
    }
    if (!band) { setNotice({ text: t.needBand, error: true }); return; }
    const selected = active.length === 1 ? find(root, active[0]) : undefined;
    if (selected?.tag === 'TableCell' && payload.startsWith('token:') && !isImage(payload)) { fillCell(payload, selected.id); return; }
    if (payload === 'tool:calc') { setCalculation({ cellId: selected?.tag === 'TableCell' ? selected.id : undefined, bandId: band.id }); return; }
    const item = createItem(payload);
    const spot = freeSpot(band, num(item, 'Width'), num(item, 'Height'), pageSize(page).contentWidth);
    place(band.id, item, spot.left, spot.top);
  };

  /** Yeni hesaplama, ifadesi yazıldıktan sonra sayfaya konur. */
  const addCalculation = (expression: string) => {
    const { bandId, cellId, left, top } = calculation!;
    setCalculation(undefined);
    if (cellId) { commit(setAttrs(root, cellId, { Text: `${find(root, cellId)!.attrs.Text ?? ''}${wrap(expression)}` })); return; }
    // Metin üreten ifadeye sayı biçimi verilmez.
    const isNumber = !/"|^(UpperCase|LowerCase|Trim|Substring|Format|AddDays)/i.test(expression);
    const item = createItem('tool:text');
    const placed = { ...item, attrs: { ...item.attrs, Text: wrap(expression), ...(isNumber && { HorzAlign: 'Right', ...defaultFormat('Decimal') }) } };
    const spot = left === undefined ? freeSpot(find(root, bandId)!, num(placed, 'Width'), num(placed, 'Height'), pageSize(page).contentWidth) : { left, top: top! };
    place(bandId, placed, spot.left, spot.top);
  };

  /** Alan boş hücreye biçimiyle girer, dolu hücrede yazının sonuna eklenir. */
  const fillCell = (payload: string, cellId: string) => {
    if (isImage(payload)) { setNotice({ text: t.imageInCell, error: true }); return; }
    const { attrs } = createItem(payload);
    const text = find(root, cellId)!.attrs.Text;
    const format = Object.fromEntries(Object.entries(attrs).filter(([name]) => name.startsWith('Format')));
    commit(setAttrs(root, cellId, text ? { Text: `${text} ${attrs.Text}` } : { Text: attrs.Text, ...format }));
    setSelection([cellId]);
  };

  /** Seçimin içinde bulunduğu veri bandı; yoksa ilki. */
  const currentData = () => {
    for (let item = active[0] ? find(root, active[0]) : undefined; item; item = parentOf(root, item.id)) if (item.tag === 'DataBand') return item;
    return bands.find((band) => band.tag === 'DataBand');
  };
  const dataBand = currentData();

  const addBand = (tag: string) => {
    const parent = /^Data(Header|Footer)Band$|^ChildBand$/.test(tag)
      ? dataBand : page;
    if (!parent) { setNotice({ text: t.needBand, error: true }); return; }
    const band = createBand(root, page, tag, 28.35, tag === 'DataBand' && schema.dataSources[0] ? { DataSource: schema.dataSources[0].name } : {});
    commit(append(root, parent.id, band));
    setSelection([band.id]);
  };
  /** Bir kez bulunabilen bant zaten varsa düğmesi onu seçer. */
  const existingBand = (tag: string) => (tag === 'DataBand' ? undefined
    : tag.startsWith('Data') ? dataBand?.children.find((child) => child.tag === tag) : bands.find((band) => band.tag === tag));
  const bandChoices = [
    ...SINGLE_BANDS.filter((tag) => !bands.some((band) => band.tag === tag)), 'DataBand',
    ...(bands.some((band) => band.tag === 'DataBand') ? ['DataHeaderBand', 'DataFooterBand', 'ChildBand'] : []),
  ];

  // ---------------------------------------------------------------- düzenleme

  const move = (moves: Move[]) => {
    let next = root;
    for (const { id, bandId, left, top, ...size } of moves) {
      const item = find(next, id)!;
      let { width, height } = size;
      // Kare kodlar esnetilirse okunmaz.
      if (isSquareBarcode(item)) width = height = width !== num(item, 'Width', 100) ? width : height;
      if (parentOf(next, id)?.id !== bandId) next = append(remove(next, new Set([id])), bandId, item);
      next = setAttrs(next, id, { Left: fmt(left), Top: fmt(top), Width: fmt(width), Height: fmt(height) });
      // Tablo boyutu sütun ve satırlardan hesaplanır; tutamaçla büyütünce onlar ölçeklenir.
      if (item.tag === 'TableObject') {
        const total = (tag: string, name: string, fallback: number) => item.children.filter((child) => child.tag === tag).reduce((sum, child) => sum + num(child, name, fallback), 0) || 1;
        const scaleX = width === num(item, 'Width', 100) ? 1 : width / total('TableColumn', 'Width', 66.15);
        const scaleY = height === num(item, 'Height', 18.9) ? 1 : height / total('TableRow', 'Height', 18.9);
        next = update(next, id, (table) => ({ ...table, children: table.children.map((child) => {
          if (child.tag === 'TableColumn' && scaleX !== 1) return { ...child, attrs: { ...child.attrs, Width: fmt(num(child, 'Width', 66.15) * scaleX) } };
          if (child.tag === 'TableRow' && scaleY !== 1) return { ...child, attrs: { ...child.attrs, Height: fmt(num(child, 'Height', 18.9) * scaleY) } };
          return child;
        }) }));
      }
      const band = find(next, bandId)!;
      if (num(band, 'Height', 37.8) < top + height) next = setAttrs(next, bandId, { Height: fmt(top + height) });
    }
    commit(next);
  };

  const objects = active.map((id) => find(root, id)!).filter(isObject);
  const selectedBand = active.length === 1 && isBand(find(root, active[0])!) ? active[0] : undefined;

  /** Üst şeritteki yazı ve kenarlık araçlarının hedefi; tablo seçiliyse bütün hücreleri. */
  const styled = active.map((id) => find(root, id)!).flatMap((item) => (item.tag === 'TableObject'
    ? item.children.filter((child) => child.tag === 'TableRow').flatMap((row) => row.children)
    : item.tag === 'TextObject' || item.tag === 'TableCell' ? [item] : []));
  const style = (values: (item: FrxNode) => Record<string, string | undefined>) =>
    commit(styled.reduce((tree, item) => setAttrs(tree, item.id, values(item)), root));
  const font = parseFont(styled[0]?.attrs.Font);
  const setFont = (values: Partial<typeof font>) => style((item) => ({ Font: formatFont({ ...parseFont(item.attrs.Font), ...values }) }));

  const deleteSelection = () => {
    if (selectedBand) commit(removeBand(root, selectedBand));
    else if (objects.length > 0) commit(remove(root, new Set(objects.map((item) => item.id))));
    else return;
    setSelection([]);
  };

  const paste = (items: FrxNode[]) => {
    const ids: string[] = [];
    let next = root;
    for (const item of items) {
      const band = (find(root, item.id) && parentOf(root, item.id)) || targetBand();
      if (!band) return;
      const copy = cloneInto(next, item);
      copy.attrs.Left = fmt(num(item, 'Left') + 2 * MM);
      copy.attrs.Top = fmt(num(item, 'Top') + 2 * MM);
      next = append(next, band.id, copy);
      const needed = num(copy, 'Top') + num(copy, 'Height', 18.9);
      if (num(find(next, band.id)!, 'Height', 37.8) < needed) next = setAttrs(next, band.id, { Height: fmt(needed) });
      ids.push(copy.id);
    }
    commit(next);
    setSelection(ids);
  };

  /** Tek nesne sayfaya, birden çok nesne ilk seçilene göre hizalanır. */
  const align = (kind: 'left' | 'center' | 'right' | 'top' | 'bottom' | 'width') => {
    const first = objects[0];
    if (!first) return;
    const single = objects.length === 1;
    const [left, width] = single ? [0, pageSize(page).contentWidth] : [num(first, 'Left'), num(first, 'Width', 100)];
    const band = parentOf(root, first.id)!;
    const [top, height] = single ? [0, num(band, 'Height', 37.8)] : [num(first, 'Top'), num(first, 'Height', 18.9)];
    commit(objects.reduce((tree, item) => {
      const w = num(item, 'Width', 100); const h = num(item, 'Height', 18.9);
      return setAttrs(tree, item.id, {
        left: { Left: fmt(left) }, center: { Left: fmt(left + (width - w) / 2) }, right: { Left: fmt(left + width - w) },
        top: { Top: fmt(top) }, bottom: { Top: fmt(top + height - h) }, width: { Width: fmt(width) },
      }[kind]);
    }, root));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (previewUrl) { if (event.key === 'Escape') setPreviewUrl(undefined); return; }
    if ((event.target as HTMLElement).closest('input, textarea, select')) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (command && key === 'z') { if (event.shiftKey) redo(); else undo(); }
    else if (command && key === 'y') redo();
    else if (command && key === 's') void save();
    else if (command && key === 'c') { if (objects.length) clipboard.current = objects; return; }
    else if (command && key === 'v') paste(clipboard.current);
    else if (command && key === 'd') paste(objects);
    else if (command && key === 'a') setSelection(bands.flatMap((band) => band.children.filter(isObject).map((item) => item.id)));
    else if (key === 'delete' || key === 'backspace') deleteSelection();
    else if (key === 'escape') setSelection([]);
    else if (arrows[key] && objects.length) {
      const step = event.shiftKey ? 0.1 * MM : MM;
      const [x, y] = arrows[key];
      commit(objects.reduce((tree, item) => setAttrs(tree, item.id, {
        Left: fmt(Math.max(0, num(item, 'Left') + x * step)), Top: fmt(Math.max(0, num(item, 'Top') + y * step)),
      }), root));
    } else return;
    event.preventDefault();
  };

  // ---------------------------------------------------------------- kaydetme ve önizleme

  const save = async () => {
    if (busy) return;
    setBusy('save');
    try {
      await onSave(serializeFrx(root));
      setHistory((current) => ({ ...current, saved: root }));
      setNotice({ text: t.saved, error: false });
    } catch (error) { fail(error, t.saveFailed); } finally { setBusy(undefined); }
  };
  const preview = async () => {
    if (busy || !onPreview) return;
    setBusy('preview');
    setNotice(undefined);
    try { setPreviewUrl(URL.createObjectURL(await onPreview(serializeFrx(root)))); }
    catch (error) { fail(error, t.previewFailed); } finally { setBusy(undefined); }
  };
  const saveFile = (url: string, extension: string) =>
    Object.assign(document.createElement('a'), { href: url, download: `${fileName}.${extension}` }).click();
  const download = () => {
    const url = URL.createObjectURL(new Blob([serializeFrx(root)], { type: 'application/xml' }));
    saveFile(url, 'frx');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="frx-designer" tabIndex={-1} onKeyDown={onKeyDown}>
      <header className="frx-toolbar">
        <Group label={t.file}>
          <button type="button" className="is-primary" onClick={save} disabled={!!busy || !dirty} title="Ctrl+S"><Icon name="save" size={22} />{busy === 'save' ? t.saving : t.save}</button>
          {onPreview && <button type="button" onClick={preview} disabled={!!busy}><Icon name="preview" size={22} />{busy === 'preview' ? t.previewing : t.preview}</button>}
          <label className="frx-button"><Icon name="open" size={22} />{t.open}
            <input type="file" accept=".frx,.xml" hidden onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              const next = load((await file.text()) || '<'); // boş dosya yeni rapor sayılmasın
              if (next.failed) setNotice({ text: t.invalidFile, error: true });
              else { commit(next.root); setSelection([]); setPageIndex(0); }
            }} />
          </label>
          <button type="button" onClick={download}><Icon name="download" size={22} />{t.download}</button>
        </Group>
        <Group label={t.edit} compact columns={2}>
          <button type="button" onClick={undo} disabled={!history.past.length} title={`${t.undo} (Ctrl+Z)`} aria-label={t.undo}><Icon name="undo" size={18} /></button>
          <button type="button" onClick={redo} disabled={!history.future.length} title={`${t.redo} (Ctrl+Y)`} aria-label={t.redo}><Icon name="redo" size={18} /></button>
          <button type="button" disabled={!objects.length} onClick={() => paste(objects)} title={`${t.duplicate} (Ctrl+D)`} aria-label={t.duplicate}><Icon name="duplicate" size={18} /></button>
          <button type="button" disabled={!objects.length && !selectedBand} onClick={deleteSelection} title={`${t.delete} (Delete)`} aria-label={t.delete}><Icon name="delete" size={18} /></button>
        </Group>
        <Group label={t.bands} compact columns={4}>
          {RIBBON_BANDS.map((tag) => {
            const existing = existingBand(tag);
            return (
              <button key={tag} type="button" className={`frx-band-button is-${bandKind(tag)}`} aria-pressed={tag === 'DataBand' ? undefined : !!existing}
                disabled={/^Data./.test(tag) && tag !== 'DataBand' && !dataBand}
                onClick={() => (existing ? setSelection([existing.id]) : addBand(tag))}>{existing ? '✓' : '+'} {t[tag]}</button>
            );
          })}
          <select className="frx-band-button is-group" value="" aria-label={t.groupHint} title={t.groupHint} disabled={!dataBand?.attrs.DataSource}
            onChange={(event) => commit(groupSorted(root, page, dataBand!, event.target.value, schema))}>
            <option value="">+ {t.group}…</option>
            {schema.dataSources.filter((source) => source.name === dataBand?.attrs.DataSource).flatMap((source) => source.fields.map((field) => (
              <option key={field.name} value={`${source.name}.${field.name}`}>{field.label}</option>
            )))}
          </select>
        </Group>
        <Group key={active.join()} label={`${t.text} · ${t.borders}`}>
          <fieldset className="frx-format" disabled={!styled.length}>
            <div>
              <select aria-label={t.font} value={font.family} onChange={(event) => setFont({ family: event.target.value })}>
                {[...new Set([font.family, ...fonts])].map((name) => <option key={name}>{name}</option>)}
              </select>
              <Commit type="number" label={t.fontSize} value={String(font.size)} onCommit={(value) => setFont({ size: Math.max(1, Number(value)) })} />
              <label title={t.color}><b>A</b><Commit type="color" label={t.color} value={toHex(styled[0]?.attrs['TextFill.Color']) ?? '#000000'} onCommit={(value) => style(() => ({ 'TextFill.Color': fromHex(value) }))} /></label>
            </div>
            <div>
              <button type="button" title={t.bold} aria-label={t.bold} aria-pressed={font.bold} onClick={() => setFont({ bold: !font.bold })}><b>B</b></button>
              <button type="button" title={t.italic} aria-label={t.italic} aria-pressed={font.italic} onClick={() => setFont({ italic: !font.italic })}><i>I</i></button>
              <button type="button" title={t.underline} aria-label={t.underline} aria-pressed={font.underline} onClick={() => setFont({ underline: !font.underline })}><u>U</u></button>
              {([['Left', t.left], ['Center', t.center], ['Right', t.right]] as const).map(([value, label]) => (
                <button key={value} type="button" title={`${t.horizontal}: ${label}`} aria-label={`${t.horizontal}: ${label}`} aria-pressed={!!styled.length && (styled[0].attrs.HorzAlign ?? 'Left') === value}
                  onClick={() => style(() => ({ HorzAlign: value }))}><Icon name={`alignText${value}`} /></button>
              ))}
              <button type="button" title={t.allBorders} aria-label={t.allBorders} onClick={() => style(() => ({ 'Border.Lines': 'All' }))}><Icon name="allBorders" /></button>
              <button type="button" title={t.noBorders} aria-label={t.noBorders} onClick={() => style(() => ({ 'Border.Lines': undefined }))}><Icon name="noBorders" /></button>
              <label title={t.fill}><Commit type="color" label={t.fill} value={toHex(styled[0]?.attrs['Fill.Color']) ?? '#ffffff'} onCommit={(value) => style(() => ({ 'Fill.Color': fromHex(value) }))} /></label>
            </div>
          </fieldset>
        </Group>
        <Group label={t.arrange} compact columns={4}>
          {([['left', t.alignLeft], ['center', t.alignCenter], ['right', t.alignRight], ['top', t.alignTop], ['bottom', t.alignBottom], ['width', t.sameWidth]] as const).map(([kind, label]) => (
            <button key={kind} type="button" title={label} aria-label={label} disabled={objects.length < (kind === 'width' ? 2 : 1)} onClick={() => align(kind)}><Icon name={kind} size={18} /></button>
          ))}
          {(['front', 'back'] as const).map((where) => (
            <button key={where} type="button" title={t[where]} aria-label={t[where]} disabled={!objects.length} onClick={() => commit(reorder(root, objects.map((item) => item.id), where))}><Icon name={where} size={18} /></button>
          ))}
        </Group>
        <Group label={t.zoom}>
          <select aria-label={t.zoom} title="Ctrl + tekerlek" value={zoomChoice} onChange={(event) => setZoom(event.target.value === 'fit' ? 'fit' : Number(event.target.value))}>
            <option value="fit">{t.fit} (%{Math.round(fit * 100)})</option>
            {ZOOMS.map((value) => <option key={value} value={value}>%{value * 100}</option>)}
          </select>
        </Group>
      </header>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={`frx-notice${notice.error ? ' is-error' : ''}`}>{notice.text}</p>}

      <aside className="frx-side">
        <h3>{t.objects}</h3>
        <div className="frx-tools">
          {TOOLS.map((tool) => <DragItem key={tool} payload={`tool:${tool}`} icon={tool} onAdd={addToBand}>{t[tool]}</DragItem>)}
        </div>
        <h3>{t.bands}</h3>
        <select value="" aria-label={t.addBand} onChange={(event) => addBand(event.target.value)}>
          <option value="">{t.addBand}</option>
          {bandChoices.map((tag) => <option key={tag} value={tag}>{t[tag as 'DataBand']}</option>)}
        </select>
        <h3>{t.data}</h3>
        <p className="frx-muted">{t.dataHint}</p>
        {fullSchema.dataSources.map((source) => (
          <details key={source.name} open>
            <summary><Icon name="source" />{source.label}</summary>
            {source.fields.map((field) => (
              <DragItem key={field.name} payload={`token:${source.name}.${field.name}`} icon={FIELD_ICONS[field.type] ?? 'string'} onAdd={addToBand}>{field.label}</DragItem>
            ))}
            {schema.dataSources.filter((item) => item.name === source.name).map((item) => (
              <button key={item.name} type="button" className="frx-add" onClick={() => commit(addDataTable(root, page, item))}><Icon name="table" />{t.addTable}</button>
            ))}
          </details>
        ))}
        <details>
          <summary><Icon name="system" />{t.system}</summary>
          {SYSTEM.map(([token, label]) => <DragItem key={token} payload={`token:${token}`} icon={token === 'Date' ? 'date' : 'number'} onAdd={addToBand}>{t[label]}</DragItem>)}
        </details>
        <Totals root={root} page={page} bands={bands} schema={schema} t={t} onChange={commit} onAdd={addToBand} />
      </aside>

      <main className="frx-main" ref={main}>
        {pages.length > 1 && (
          <nav className="frx-pages">
            {pages.map((item, index) => <button key={item.id} type="button" aria-pressed={item === page} onClick={() => { setPageIndex(index); setSelection([]); }}>{item.attrs.Name}</button>)}
          </nav>
        )}
        <Canvas schema={schema} images={images}
          page={page} selection={active} zoom={zoom} t={t}
          onSelect={(ids) => setSelection(ids)}
          onMove={move}
          onBandHeight={(id, height) => commit(setAttrs(root, id, { Height: fmt(height) }))}
          onText={(id, text) => commit(setAttrs(root, id, { Text: text }))}
          onDropCell={fillCell}
          onLineSize={(table, line, size) => {
            const next = resizeLine(root, table, line, size);
            const band = parentOf(next, table.id)!;
            const needed = num(table, 'Top') + num(find(next, table.id)!, 'Height');
            commit(num(band, 'Height', 37.8) < needed ? setAttrs(next, band.id, { Height: fmt(needed) }) : next);
          }}
          onDropItem={(payload, bandId, left, top) => (payload === 'tool:calc' ? setCalculation({ bandId, left, top }) : place(bandId, createItem(payload), left, top))}
        />
      </main>

      <aside className="frx-side frx-properties">
        <Properties key={active.join()} root={root} page={page} selection={active} schema={schema} images={images} fonts={fonts} t={t} onChange={commit} onSelect={setSelection} />
      </aside>

      {calculation && <ExpressionDialog value="" root={root} schema={schema} t={t} onApply={addCalculation} onClose={() => setCalculation(undefined)} />}
      {previewUrl && (
        <div className="frx-preview" role="dialog" aria-modal="true" aria-label={t.preview}>
          <div>
            <button type="button" onClick={() => saveFile(previewUrl, 'pdf')}>{t.downloadPdf}</button>
            <button type="button" autoFocus onClick={() => setPreviewUrl(undefined)}>{t.close}</button>
          </div>
          <iframe src={previewUrl} title={t.preview} />
        </div>
      )}
    </div>
  );
}

function Group({ label, compact, columns = 3, children }: { label: string; compact?: boolean; columns?: number; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={`frx-group${compact ? ' is-compact' : ''}`}>
      <div style={compact ? { gridTemplateColumns: `repeat(${columns}, auto)` } : undefined}>{children}</div>
      <small aria-hidden="true">{label}</small>
    </div>
  );
}

/** Tıklanınca seçili banda eklenir, sürüklenince bırakıldığı yere. Firefox düğmeleri sürüklemediği için div'dir. */
function DragItem({ payload, icon, onAdd, children }: { payload: string; icon: IconName; onAdd: (payload: string) => void; children: ReactNode }) {
  return (
    <div
      role="button" tabIndex={0} draggable className="frx-item"
      onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, payload); event.dataTransfer.effectAllowed = 'copy'; }}
      onClick={() => onAdd(payload)}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onAdd(payload); } }}
    ><Icon name={icon} /><span>{children}</span></div>
  );
}

function Totals({ root, page, bands, schema, t, onChange, onAdd }: {
  root: FrxNode; page: FrxNode; bands: FrxNode[]; schema: ReportSchema; t: Messages; onChange: (root: FrxNode) => void; onAdd: (payload: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('Sum');
  const dataBands = bands.filter((band) => band.tag === 'DataBand' && band.attrs.DataSource);
  const fields = dataBands.flatMap((band) => {
    const source = schema.dataSources.find((item) => item.name === band.attrs.DataSource);
    return (source?.fields ?? [])
      .filter((field) => type === 'Count' || field.type === 'Decimal' || field.type === 'Int32')
      .map((field) => ({ value: `${source!.name}.${field.name}`, label: `${source!.label} › ${field.label}` }));
  });
  const [field, setField] = useState('');
  const hosts = bands.filter((band) => /^(GroupFooter|DataFooter|ReportSummary|PageFooter|ColumnFooter)Band$/.test(band.tag));
  const [host, setHost] = useState('');
  const chosenField = field || (fields[0] ? `[${fields[0].value}]` : '');
  const chosenHost = hosts.find((band) => band.attrs.Name === host) ?? hosts[0];

  const add = () => {
    // Toplam, ifadede geçen kaynağın bandında biriktirilir.
    const evaluator = (dataBands.find((band) => chosenField.includes(`[${band.attrs.DataSource}.`)) ?? dataBands[0]).attrs.Name;
    const name = uniqueName(root, 'Total');
    // Toplamın basılacağı bant yoksa rapor özeti açılır.
    const target = chosenHost ?? createBand(root, page, 'ReportSummaryBand');
    const base = chosenHost ? root : append(root, page.id, target);
    const next = addTotal(base, {
      Name: name, ...(type !== 'Sum' && { TotalType: type }), ...(type !== 'Count' && { Expression: chosenField }),
      Evaluator: evaluator, PrintOn: target.attrs.Name,
    });
    // Toplam, topladığı sütunun altına hizalanır.
    const column = bands.find((band) => band.attrs.Name === evaluator)?.children.find((item) => item.tag === 'TextObject' && item.attrs.Text === wrap(chosenField));
    const { contentWidth } = pageSize(page);
    const width = column ? num(column, 'Width', 100) : 113.4;
    const spot = freeSpot(target, width, 18.9, contentWidth, column ? num(column, 'Left') : contentWidth - width);
    const placed = append(next, target.id, node('TextObject', {
      Name: uniqueName(next, 'Text'), Left: fmt(spot.left), Top: fmt(spot.top), Width: fmt(width), Height: '18.9',
      Text: `[${name}]`, Font: column?.attrs.Font ? formatFont({ ...parseFont(column.attrs.Font), bold: true }) : 'Arial, 10pt, style=Bold',
      HorzAlign: 'Right', VertAlign: 'Center', ...(type !== 'Count' && defaultFormat('Decimal')),
    }));
    onChange(num(target, 'Height', 37.8) < spot.top + 18.9 ? setAttrs(placed, target.id, { Height: fmt(spot.top + 18.9) }) : placed);
    setOpen(false);
  };

  return (
    <>
      <h3>{t.totals}</h3>
      {totalsOf(root).map((total) => (
        <div key={total.id} className="frx-row">
          <DragItem payload={`token:${total.attrs.Name}`} icon="total" onAdd={onAdd}>{total.attrs.Name} · {t[(total.attrs.TotalType ?? 'Sum') as 'Sum'] ?? total.attrs.TotalType}</DragItem>
          <button type="button" aria-label={`${t.delete} ${total.attrs.Name}`} onClick={() => onChange(removeTotal(root, total.id))}>×</button>
        </div>
      ))}
      {!open ? <button type="button" disabled={!dataBands.length} title={dataBands.length ? undefined : t.totalHint} onClick={() => setOpen(true)}>{t.addTotal}</button> : (
        <div className="frx-form">
          <Field label={t.totalType}>
            <select value={type} onChange={(event) => { setType(event.target.value); setField(''); }}>
              {(['Sum', 'Count', 'Avg', 'Min', 'Max'] as const).map((name) => <option key={name} value={name}>{t[name]}</option>)}
            </select>
          </Field>
          <ValueField label={t.totalField} value={chosenField} options={fields} root={root} schema={schema} t={t} onChange={setField} />
          <Field label={t.totalBand}>
            <select value={chosenHost?.attrs.Name ?? ''} onChange={(event) => setHost(event.target.value)}>
              {!hosts.length && <option value="">{t.ReportSummaryBand}</option>}
              {hosts.map((band) => <option key={band.id} value={band.attrs.Name}>{t[band.tag as 'DataBand']} ({band.attrs.Name})</option>)}
            </select>
          </Field>
          <div className="frx-pair">
            <button type="button" className="is-primary" disabled={!chosenField} onClick={add}>{t.add}</button>
            <button type="button" onClick={() => setOpen(false)}>{t.cancel}</button>
          </div>
        </div>
      )}
    </>
  );
}
