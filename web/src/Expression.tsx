import { useRef, useState, type ReactNode } from 'react';
import type { Messages } from './messages';
import { endOfToken, totalsOf, type FrxNode, type ReportSchema } from './model';

/** Metnin tamamı tek bir köşeli parantezli ifadeyse içindekini döndürür: "[[A.B] * 2]" → "[A.B] * 2", "[A.B]" → "[A.B]". */
export function unwrap(text: string): string | undefined {
  if (!text.startsWith('[') || endOfToken(text, 0) !== text.length - 1) return undefined;
  const inner = text.slice(1, -1);
  return isName(inner) ? text : inner;
}

/** İfadeyi metne yazılacak hale getirir; tek alan ikinci kez parantezlenmez. */
export const wrap = (expression: string) => (/^\[[^[\]]*\]$/.test(expression) && isName(expression.slice(1, -1)) ? expression : `[${expression}]`);

const isName = (text: string) => /^[\p{L}_][\p{L}\p{Nd}_]*(\.[\p{L}_][\p{L}\p{Nd}_]*|#)?$/u.test(text);

/** Yalnızca açık kalan parantez ve tırnağı yakalar; asıl denetim sunucudadır. */
function isBalanced(expression: string): boolean {
  const open: string[] = [];
  let quoted = false;
  for (const character of expression) {
    if (character === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (character === '(' || character === '[') open.push(character);
    else if (character === ')' || character === ']') if (open.pop() !== (character === ')' ? '(' : '[')) return false;
  }
  return !quoted && open.length === 0 && expression.trim() !== '';
}

// "|" imlecin duracağı yerdir.
const FUNCTIONS = [
  ['fnIf', 'IIf(| > 0, "", "")'], ['fnRound', 'Round(|, 2)'], ['fnAbs', 'Abs(|)'], ['fnMin', 'Minimum(|, 0)'], ['fnMax', 'Maximum(|, 0)'],
  ['fnFormatNumber', 'FormatNumber(|, 2)'], ['fnFormatDate', 'FormatDateTime(|, "dd.MM.yyyy")'], ['fnYear', 'Year(|)'], ['fnMonth', 'Month(|)'], ['fnDay', 'Day(|)'],
  ['fnAddDays', 'AddDays(|, 30)'], ['fnUpper', 'UpperCase(|)'], ['fnLower', 'LowerCase(|)'], ['fnTrim', 'Trim(|)'], ['fnSubstring', 'Substring(|, 0, 10)'], ['fnLength', 'Length(|)'],
] as const satisfies readonly (readonly [keyof Messages, string])[];

const OPERATORS = [['+', ' + '], ['−', ' - '], ['×', ' * '], ['÷', ' / '], ['(', '('], [')', ')'], ['=', ' == '], ['≠', ' != '], ['>', ' > '], ['<', ' < '], ['≥', ' >= '], ['≤', ' <= ']] as const;
const LOGIC = [['and', ' && '], ['or', ' || '], ['not', '!']] as const;

export function ExpressionDialog({ title, example, value, root, schema, t, onApply, onClose }: {
  title?: string; example?: string; value: string; root: FrxNode; schema: ReportSchema; t: Messages; onApply: (expression: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLTextAreaElement>(null);
  const insert = (snippet: string) => {
    const area = input.current!;
    const [start, end] = [area.selectionStart, area.selectionEnd];
    const caret = snippet.indexOf('|');
    // Seçili metin işlevin içine alınır.
    const added = snippet.replace('|', caret < 0 ? '' : text.slice(start, end));
    setText(text.slice(0, start) + added + text.slice(end));
    const position = start + (caret < 0 ? added.length : caret + (end - start));
    requestAnimationFrame(() => { area.focus(); area.setSelectionRange(position, position); });
  };
  const valid = isBalanced(text);
  const totals = totalsOf(root);
  return (
    <div className="frx-dialog" onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title ?? t.calculation}>
        <h3>{title ?? t.calculation}</h3>
        <textarea ref={input} rows={4} autoFocus spellCheck={false} aria-label={t.calculation} placeholder={example ?? t.calculationExample} value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && event.ctrlKey && valid) onApply(text.trim()); }} />
        <div className="frx-operators">
          {OPERATORS.map(([label, snippet]) => <button key={label} type="button" onClick={() => insert(snippet)}>{label}</button>)}
          {LOGIC.map(([key, snippet]) => <button key={key} type="button" onClick={() => insert(snippet)}>{t[key]}</button>)}
        </div>
        <div className="frx-pair">
          <select value="" aria-label={t.insertField} onChange={(event) => insert(event.target.value)}>
            <option value="">{t.insertField}</option>
            {schema.dataSources.map((source) => (
              <optgroup key={source.name} label={source.label}>
                {source.fields.map((field) => <option key={field.name} value={`[${source.name}.${field.name}]`}>{field.label}</option>)}
              </optgroup>
            ))}
            {totals.length > 0 && <optgroup label={t.totals}>{totals.map((total) => <option key={total.id} value={`[${total.attrs.Name}]`}>{total.attrs.Name}</option>)}</optgroup>}
            <optgroup label={t.system}><option value="[Date]">{t.today}</option><option value="[Row#]">{t.rowNo}</option><option value="[Page]">{t.pageNo}</option></optgroup>
          </select>
          <select value="" aria-label={t.insertFunction} onChange={(event) => insert(event.target.value)}>
            <option value="">{t.insertFunction}</option>
            {FUNCTIONS.map(([key, snippet]) => <option key={key} value={snippet}>{t[key]}</option>)}
          </select>
        </div>
        <p className="frx-muted">{t.calculationHint}</p>
        <div className="frx-actions">
          <button type="button" onClick={onClose}>{t.cancel}</button>
          <button type="button" className="is-primary" disabled={!valid} onClick={() => onApply(text.trim())}>{t.apply}</button>
        </div>
      </div>
    </div>
  );
}

/** Alan seçimi; yanındaki düğmeyle alan yerine hesaplama ifadesi yazılır. `value` ifadenin kendisidir: "[Orders.Total]". */
export function ValueField({ label, value, options, root, schema, t, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; root: FrxNode; schema: ReportSchema; t: Messages; onChange: (expression: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const known = options.some((option) => `[${option.value}]` === value);
  let dialog: ReactNode;
  if (open) dialog = <ExpressionDialog value={value} root={root} schema={schema} t={t} onClose={() => setOpen(false)} onApply={(next) => { setOpen(false); onChange(next); }} />;
  return (
    <div className="frx-field">
      <span>{label}</span>
      <span className="frx-row">
        <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
          {!known && <option value={value}>{value || '—'}</option>}
          {options.map((option) => <option key={option.value} value={`[${option.value}]`}>{option.label}</option>)}
        </select>
        <button type="button" className="frx-fx" title={t.calculation} aria-label={`${label}: ${t.calculation}`} onClick={() => setOpen(true)}>fx</button>
      </span>
      {dialog}
    </div>
  );
}
