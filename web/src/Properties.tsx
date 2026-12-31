import { useEffect, useState, type ReactNode } from 'react';
import { Conditions } from './Conditions';
import { ExpressionDialog, ValueField, unwrap, wrap } from './Expression';
import type { Messages } from './messages';
import {
  BARCODES, CHART_TYPES, FORMATS, MM, append, barcodeAttrs, changeTable, chartData, find, fmt, groupSorted, isSquareBarcode, mergeCells, resizeLine, node, num, pageSize, parentOf, remove, rename, setAttrs, setPage, tableGrid, walk,
  type FrxNode, type ReportSchema,
} from './model';
import { formatFont, fromHex, parseFont, toHex } from './style';

interface Props {
  root: FrxNode;
  page: FrxNode;
  selection: string[];
  schema: ReportSchema;
  images: { value: string; label: string }[];
  fonts: string[];
  t: Messages;
  onChange: (root: FrxNode) => void;
  onSelect: (ids: string[]) => void;
}

const PAPERS: Record<string, [number, number]> = { A3: [297, 420], A4: [210, 297], A5: [148, 210], '80 mm': [80, 297] };

export function Properties({ root, page, selection, schema, images, fonts, t, onChange, onSelect }: Props) {
  const chosen = selection.map((id) => find(root, id)).filter((item) => item !== undefined);
  const conditions = (items: FrxNode[]) => <Conditions items={items} root={root} schema={schema} t={t} onChange={onChange} />;
  if (selection.length > 1 && chosen.every((item) => item.tag === 'TableCell')) {
    const table = parentOf(root, parentOf(root, selection[0])!.id)!;
    return (
      <>
        <h3>{t.table}</h3>
        <p className="frx-muted">{selection.length} {t.cellsSelected}</p>
        <button type="button" onClick={() => {
          const merged = mergeCells(root, table, selection);
          onChange(merged.root);
          onSelect([merged.id]);
        }}>{t.mergeCells}</button>
        {conditions(chosen)}
      </>
    );
  }
  if (selection.length > 1) return <><p className="frx-muted">{selection.length} {t.multi}</p>{conditions(chosen)}</>;
  const item = find(root, selection[0]) ?? page;
  const { attrs } = item;
  const set = (values: Record<string, string | undefined>) => onChange(setAttrs(root, item.id, values));
  const isText = item.tag === 'TextObject' || item.tag === 'TableCell';

  const mm = (label: string, name: string, fallback: number) => (
    <Field label={label}>
      <Commit type="number" value={String(Math.round((num(item, name, fallback) / MM) * 10) / 10)}
        onCommit={(value) => onChange(setAttrs(root, item.id, { [name]: fmt(Math.max(0, Number(value)) * MM) }))} />
    </Field>
  );
  const check = (label: string, name: string, fallback = false) => (
    <label className="frx-check">
      <input type="checkbox" checked={(attrs[name] ?? String(fallback)) === 'true'} onChange={(event) => set({ [name]: String(event.target.checked) })} />{label}
    </label>
  );
  const select = (label: string, name: string, options: [string, string][], fallback = '') => (
    <Field label={label}>
      <select value={attrs[name] ?? fallback} onChange={(event) => set({ [name]: event.target.value || undefined })}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </Field>
  );
  const color = (label: string, name: string, fallback?: string) => {
    const hex = toHex(attrs[name]) ?? fallback;
    return (
      <Field label={label}>
        <span className="frx-row">
          <Commit type="color" value={hex ?? '#ffffff'} onCommit={(value) => set({ [name]: fromHex(value) })} />
          {attrs[name] && <button type="button" onClick={() => set({ [name]: undefined })}>{t.none}</button>}
        </span>
      </Field>
    );
  };

  if (item.tag === 'ReportPage') {
    const size = pageSize(page);
    const paper = Object.entries(PAPERS).find(([, [a, b]]) => (a === size.width && b === size.height) || (b === size.width && a === size.height))?.[0] ?? '';
    const apply = (width: number, height: number, landscape: boolean) => onChange(setPage(root, page.id, {
      PaperWidth: String(width), PaperHeight: String(height), Landscape: landscape ? 'true' : undefined, RawPaperSize: undefined,
    }));
    const landscape = attrs.Landscape === 'true';
    const pageField = (label: string, name: string, value: number, min = 0) => (
      <Field label={label}>
        <Commit type="number" value={String(value)} onCommit={(next) => onChange(setPage(root, page.id, { [name]: String(Math.max(min, Number(next))) }))} />
      </Field>
    );
    return (
      <>
        <h3>{t.page}</h3>
        <Field label={t.paper}>
          <select value={paper} onChange={(event) => {
            const [a, b] = PAPERS[event.target.value];
            apply(landscape ? b : a, landscape ? a : b, landscape);
          }}>
            {!paper && <option value="">{t.custom}</option>}
            {Object.keys(PAPERS).map((name) => <option key={name}>{name}</option>)}
          </select>
        </Field>
        <Field label={t.orientation}>
          <select value={String(landscape)} onChange={(event) => apply(size.height, size.width, event.target.value === 'true')}>
            <option value="false">{t.portrait}</option><option value="true">{t.landscape}</option>
          </select>
        </Field>
        <div className="frx-pair">{pageField(t.width, 'PaperWidth', size.width, 30)}{pageField(t.height, 'PaperHeight', size.height, 30)}</div>
        <h4>{t.margins}</h4>
        <div className="frx-pair">
          {pageField(t.left, 'LeftMargin', size.left)}{pageField(t.right, 'RightMargin', size.right)}
          {pageField(t.top, 'TopMargin', size.top)}{pageField(t.bottom, 'BottomMargin', size.bottom)}
        </div>
      </>
    );
  }

  const allFields = schema.dataSources.flatMap((source) => source.fields.map((field) => ({ value: `${source.name}.${field.name}`, label: `${source.label} › ${field.label}` })));
  const fieldOptions = allFields.map((field) => <option key={field.value} value={field.value}>{field.label}</option>);

  if (item.tag.endsWith('Band')) {
    const sort = item.children.find((child) => child.tag === 'Sort');
    const sortItem = sort?.children[0];
    const setSort = (field: string, descending: boolean) => {
      const base = sort ? remove(root, new Set([sort.id])) : root;
      onChange(field ? append(base, item.id, node('Sort', {}, [node('Sort', { Expression: `[${field}]`, ...(descending && { Descending: 'true' }) })])) : base);
    };
    const sortField = sortItem?.attrs.Expression?.slice(1, -1) ?? '';
    return (
      <>
        <h3>{t[item.tag as 'DataBand'] ?? item.tag}</h3>
        <NameField item={item} root={root} t={t} onChange={onChange} />
        {mm(`${t.height} (mm)`, 'Height', 37.8)}
        {item.tag === 'DataBand' && (
          <>
            {select(t.dataSource, 'DataSource', [['', '—'], ...schema.dataSources.map((source): [string, string] => [source.name, source.label])])}
            <Field label={t.sort}>
              <select value={sortField} onChange={(event) => setSort(event.target.value, false)}><option value="">—</option>{fieldOptions}</select>
            </Field>
            {sortField && (
              <label className="frx-check">
                <input type="checkbox" checked={sortItem?.attrs.Descending === 'true'} onChange={(event) => setSort(sortField, event.target.checked)} />{t.descending}
              </label>
            )}
            <Field label={t.group}>
              <select value="" onChange={(event) => onChange(groupSorted(root, page, item, event.target.value, schema))}>
                <option value="">{t.groupBy}…</option>
                {allFields.filter((field) => field.value.startsWith(`${attrs.DataSource}.`)).map((field) => <option key={field.value} value={field.value}>{field.label}</option>)}
              </select>
            </Field>
          </>
        )}
        {item.tag === 'GroupHeaderBand' && (
          <ValueField label={t.groupBy} value={attrs.Condition ?? ''} options={allFields} root={root} schema={schema} t={t} onChange={(Condition) => set({ Condition })} />
        )}
        {/^(DataHeader|GroupHeader|DataFooter|GroupFooter)Band$/.test(item.tag) && check(t.repeat, 'RepeatOnEveryPage')}
        {/^(Data|GroupHeader|ReportSummary)Band$/.test(item.tag) && check(t.newPage, 'StartNewPage')}
        {check(t.canGrow, 'CanGrow')}
        {color(t.fill, 'Fill.Color')}
        {conditions([item])}
        {item.tag === 'DataBand' && attrs.VisibleExpression && <p className="frx-muted">{t.hiddenRows}</p>}
      </>
    );
  }

  const font = parseFont(attrs.Font);
  const setFont = (values: Partial<typeof font>) => set({ Font: formatFont({ ...font, ...values }) });
  const lines = attrs['Border.Lines'] ?? 'None';
  const toggleLine = (side: string) => {
    const sides = ['Left', 'Right', 'Top', 'Bottom'];
    const current = lines === 'All' ? sides : lines.split(/,\s*/).filter((name) => sides.includes(name));
    const next = sides.filter((name) => (name === side) !== current.includes(name));
    set({ 'Border.Lines': next.length === 4 ? 'All' : next.join(', ') || undefined });
  };
  const formatKey = !attrs.Format || attrs.Format === 'General' ? 'none'
    : Object.keys(FORMATS).find((key) => FORMATS[key].Format === attrs.Format) ?? 'other';
  const setFormat = (key: string) => set({
    ...Object.fromEntries(Object.keys(attrs).filter((name) => /^Format(\.|$)/.test(name)).map((name) => [name, undefined])), ...FORMATS[key],
  });

  return (
    <>
      <h3>{({ TextObject: t.text, TableCell: t.table, LineObject: t.line, ShapeObject: t.shape, PictureObject: t.picture, BarcodeObject: t.barcode, ChartObject: t.chart, TableObject: t.table } as Record<string, string>)[item.tag] ?? item.tag}</h3>
      {isText && (
        <>
          <Field label={t.content}><Commit type="textarea" value={attrs.Text ?? ''} onCommit={(value) => set({ Text: value })} /></Field>
          <select value="" aria-label={t.insertField} onChange={(event) => set({ Text: `${attrs.Text ?? ''}[${event.target.value}]` })}>
            <option value="">{t.insertField}</option>{fieldOptions}
          </select>
          <CalculationButton text={attrs.Text ?? ''} root={root} schema={schema} t={t} onChange={(Text) => set({ Text })} />
          <Field label={t.font}>
            <select value={font.family} onChange={(event) => setFont({ family: event.target.value })}>
              {[...new Set([font.family, ...fonts])].map((name) => <option key={name}>{name}</option>)}
            </select>
          </Field>
          <div className="frx-row">
            <Commit type="number" label={t.font} value={String(font.size)} onCommit={(value) => setFont({ size: Math.max(1, Number(value)) })} />
            <button type="button" title={t.bold} aria-pressed={font.bold} onClick={() => setFont({ bold: !font.bold })}><b>B</b></button>
            <button type="button" title={t.italic} aria-pressed={font.italic} onClick={() => setFont({ italic: !font.italic })}><i>I</i></button>
            <button type="button" title={t.underline} aria-pressed={font.underline} onClick={() => setFont({ underline: !font.underline })}><u>U</u></button>
          </div>
          <div className="frx-pair">
            {select(t.horizontal, 'HorzAlign', [['Left', t.left], ['Center', t.center], ['Right', t.right], ['Justify', t.justify]], 'Left')}
            {select(t.vertical, 'VertAlign', [['Top', t.top], ['Center', t.middle], ['Bottom', t.bottom]], 'Top')}
          </div>
          <Field label={t.format}>
            <select value={formatKey} onChange={(event) => setFormat(event.target.value)}>
              {formatKey === 'other' && <option value="other">{t.other}</option>}
              {(['none', 'number', 'currency', 'date', 'time'] as const).map((key) => <option key={key} value={key}>{t[key]}</option>)}
            </select>
          </Field>
          {check(t.wordWrap, 'WordWrap', true)}
          {item.tag === 'TextObject' && check(t.canGrow, 'CanGrow')}
          {color(t.color, 'TextFill.Color', '#000000')}
        </>
      )}
      {item.tag === 'BarcodeObject' && (
        <>
          <Field label={t.barcodeType}>
            <select value={attrs.Barcode ?? 'Code39'} onChange={(event) => set(barcodeAttrs(event.target.value, item))}>
              {[...new Set([attrs.Barcode ?? 'Code39', ...Object.keys(BARCODES)])].map((name) => <option key={name}>{name}</option>)}
            </select>
          </Field>
          <Field label={t.content}><Commit type="textarea" value={attrs.Text ?? ''} onCommit={(value) => set({ Text: value, AllowExpressions: 'true' })} /></Field>
          <select value="" aria-label={t.insertField} onChange={(event) => set({
            // Örnek içerik verinin başına yapışmasın.
            Text: `${Object.values(BARCODES).includes(attrs.Text ?? '') ? '' : attrs.Text ?? ''}[${event.target.value}]`, AllowExpressions: 'true',
          })}>
            <option value="">{t.insertField}</option>{fieldOptions}
          </select>
          <CalculationButton text={Object.values(BARCODES).includes(attrs.Text ?? '') ? '' : attrs.Text ?? ''} root={root} schema={schema} t={t} onChange={(Text) => set({ Text, AllowExpressions: 'true' })} />
          {attrs.Barcode !== 'QR Code' && <p className="frx-muted">{attrs.Barcode?.startsWith('EAN') ? t.digitsHint : t.barcodeHint}</p>}
          {check(t.showText, 'ShowText', true)}
          {attrs.Barcode === 'QR Code' && select(t.errorCorrection, 'Barcode.ErrorCorrection', [['L', '%7'], ['M', '%15'], ['Q', '%25'], ['H', '%30']], 'L')}
          {color(t.barcodeColor, 'Barcode.Color', '#000000')}
        </>
      )}
      {item.tag === 'ChartObject' && (() => {
        const source = schema.dataSources.find((other) => other.name === attrs.DataSource);
        const options = allFields.filter((field) => field.value.startsWith(`${attrs.DataSource}.`));
        return (
          <>
            {parentOf(root, item.id)?.tag === 'DataBand' && <p className="frx-warning">{t.chartInData}</p>}
            {select(t.chartType, 'ChartType', CHART_TYPES.map((type): [string, string] => [type, t[type]]), 'Column')}
            <Field label={t.chartTitle}><Commit type="text" value={attrs.Title ?? ''} onCommit={(value) => set({ Title: value || undefined })} /></Field>
            <Field label={t.dataSource}>
              <select value={source?.name ?? ''} onChange={(event) => set(chartData(schema.dataSources.find((other) => other.name === event.target.value)!))}>
                {!source && <option value="">—</option>}
                {schema.dataSources.map((other) => <option key={other.name} value={other.name}>{other.label}</option>)}
              </select>
            </Field>
            <ValueField label={t.category} value={attrs.Category ?? ''} options={options} root={root} schema={schema} t={t} onChange={(Category) => set({ Category })} />
            {select(t.totalType, 'Aggregate', [['Sum', t.Sum], ['Avg', t.Avg], ['Count', t.Count]], 'Sum')}
            {attrs.Aggregate !== 'Count' && (
              <ValueField label={t.value} value={attrs.Value ?? ''} root={root} schema={schema} t={t} onChange={(Value) => set({ Value })}
                options={options.filter((field) => source?.fields.some((other) => `${source.name}.${other.name}` === field.value && /^(Decimal|Int32)$/.test(other.type)))} />
            )}
            {check(t.showValues, 'ShowValues', true)}
            {attrs.ChartType !== 'Pie' && check(t.sortByValue, 'SortByValue')}
            <p className="frx-muted">{t.chartHint}</p>
          </>
        );
      })()}
      {item.tag === 'PictureObject' && (
        <>
          {images.length > 0 && (
            <Field label={t.imageField}>
              <select value={attrs.DataColumn ?? ''} onChange={(event) => set({ DataColumn: event.target.value || undefined, ...(event.target.value && { Image: undefined }) })}>
                <option value="">—</option>
                {images.map((field) => <option key={field.value} value={field.value}>{field.label}</option>)}
              </select>
            </Field>
          )}
          <label className="frx-button">{t.chooseImage}
            <input type="file" accept="image/png,image/jpeg" hidden onChange={async (event) => {
              const file = event.target.files?.[0];
              if (file) set({ Image: await readBase64(file), DataColumn: undefined });
            }} />
          </label>
        </>
      )}
      {item.tag === 'TableObject' && <p className="frx-muted">{t.cellHint}</p>}
      {item.tag === 'TableCell' ? <CellSize root={root} cell={item} t={t} onChange={onChange} /> : (
        <>
          <h4>{t.position}</h4>
          <div className="frx-pair">
            {mm(t.left, 'Left', 0)}{mm(t.top, 'Top', 0)}
            {isSquareBarcode(item) ? (
              <Field label={t.size}>
                <Commit type="number" value={String(Math.round((num(item, 'Width', 94.5) / MM) * 10) / 10)}
                  onCommit={(value) => { const side = fmt(Math.max(5, Number(value)) * MM); set({ Width: side, Height: side }); }} />
              </Field>
            ) : item.tag !== 'TableObject' && <>{mm(t.width, 'Width', 100)}{mm(t.height, 'Height', 18.9)}</>}
          </div>
        </>
      )}
      {item.tag !== 'LineObject' && item.tag !== 'TableObject' && color(t.fill, 'Fill.Color')}
      {(isText || item.tag === 'PictureObject' || item.tag === 'ChartObject') && (
        <Field label={t.border} group>
          <span className="frx-row">
            {([['Left', t.left], ['Top', t.top], ['Right', t.right], ['Bottom', t.bottom]] as const).map(([side, label]) => (
              <button key={side} type="button" aria-pressed={lines === 'All' || lines.includes(side)} onClick={() => toggleLine(side)}>{label}</button>
            ))}
          </span>
        </Field>
      )}
      {item.tag !== 'TableObject' && item.tag !== 'BarcodeObject' && color(t.borderColor, 'Border.Color', '#000000')}
      {conditions([item])}
      {item.tag !== 'TableCell' && <NameField item={item} root={root} t={t} onChange={onChange} />}
    </>
  );
}

/** Metnin tamamı bir hesaplamaysa onu düzenler, değilse sona yenisini ekler. */
function CalculationButton({ text, root, schema, t, onChange }: { text: string; root: FrxNode; schema: ReportSchema; t: Messages; onChange: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = unwrap(text);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>{current ? t.editCalculation : t.addCalculation}</button>
      {open && <ExpressionDialog value={current ?? ''} root={root} schema={schema} t={t} onClose={() => setOpen(false)}
        onApply={(expression) => { setOpen(false); onChange(current ? wrap(expression) : text + wrap(expression)); }} />}
    </>
  );
}

function CellSize({ root, cell, t, onChange }: {
  root: FrxNode; cell: FrxNode; t: Messages; onChange: (root: FrxNode) => void;
}) {
  const row = parentOf(root, cell.id)!;
  const table = parentOf(root, row.id)!;
  const { columns, rows, cells } = tableGrid(table);
  const change = (action: 'add' | 'remove', what: 'column' | 'row') => onChange(changeTable(root, table, cell.id, action, what));
  const size = (label: string, line: FrxNode, name: string, fallback: number) => (
    <Field label={label}>
      <Commit type="number" value={String(Math.round((num(line, name, fallback) / MM) * 10) / 10)} onCommit={(value) => onChange(resizeLine(root, table, line.id, Number(value) * MM))} />
    </Field>
  );
  const merged = num(cell, 'ColSpan', 1) > 1 || num(cell, 'RowSpan', 1) > 1;
  return (
    <>
      <div className="frx-pair">{size(t.columnWidth, columns[cells[rows.indexOf(row)].indexOf(cell)], 'Width', 66.15)}{size(t.rowHeight, row, 'Height', 18.9)}</div>
      <div className="frx-pair">
        <button type="button" onClick={() => change('add', 'column')}>{t.addColumn}</button>
        <button type="button" onClick={() => change('add', 'row')}>{t.addRow}</button>
        <button type="button" disabled={columns.length < 2} onClick={() => change('remove', 'column')}>{t.removeColumn}</button>
        <button type="button" disabled={rows.length < 2} onClick={() => change('remove', 'row')}>{t.removeRow}</button>
      </div>
      {merged ? <button type="button" onClick={() => onChange(setAttrs(root, cell.id, { ColSpan: undefined, RowSpan: undefined }))}>{t.splitCell}</button>
        : <p className="frx-muted">{t.shiftHint}</p>}
    </>
  );
}

function NameField({ item, root, t, onChange }: { item: FrxNode; root: FrxNode; t: Messages; onChange: (root: FrxNode) => void }) {
  return (
    <Field label={t.name}>
      <Commit type="text" value={item.attrs.Name ?? ''} onCommit={(value) => {
        const taken = walk(root).some((other) => other.id !== item.id && other.attrs.Name === value);
        if (/^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(value) && !taken) onChange(rename(root, item.id, value));
      }} />
    </Field>
  );
}

export function Field({ label, group, children }: { label: string; group?: boolean; children: ReactNode }) {
  // Düğme grubu <label> içinde olursa yazıya tıklamak ilk düğmeye basar.
  if (group) return <div className="frx-field"><span>{label}</span>{children}</div>;
  return <label className="frx-field"><span>{label}</span>{children}</label>;
}

/** Değeri yazarken değil, alan bırakılınca işler; her tuş ayrı bir geri alma adımı olmaz. */
export function Commit({ type, value, label, onCommit }: { type: 'text' | 'number' | 'color' | 'textarea'; value: string; label?: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft === value) return;
    if (type === 'number' && (draft === '' || !Number.isFinite(Number(draft)))) setDraft(value);
    else { onCommit(draft); setDraft(value); }
  };
  useEffect(() => {
    if (type !== 'color' || draft === value) return undefined;
    const timer = setTimeout(() => onCommit(draft), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  const common = { value: draft, 'aria-label': label, onBlur: commit };
  if (type === 'textarea') return <textarea rows={3} {...common} onChange={(event) => setDraft(event.target.value)} />;
  return (
    <input type={type} step="any" {...common} onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') commit(); }} />
  );
}

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});
