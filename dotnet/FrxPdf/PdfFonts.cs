using System.Text;

namespace FrxPdf;

/// <summary>Belgede kullanılan yazı tipleri; her biri sona yalnızca kullanılan harfleriyle gömülür.</summary>
internal sealed class PdfFonts
{
    private readonly Dictionary<TrueTypeFont, Entry> _entries = [];

    public Entry Get(TrueTypeFont font)
    {
        if (!_entries.TryGetValue(font, out var entry))
        {
            entry = new Entry(font, $"F{_entries.Count + 1}");
            _entries[font] = entry;
        }

        return entry;
    }

    /// <summary>Yazı tiplerini dosyaya yazar ve kaynak sözlüğünü döndürür.</summary>
    public string Write(PdfFile file) =>
        string.Concat(_entries.Values.Select(entry => $"/{entry.Name} {entry.Write(file)} 0 R "));

    internal sealed class Entry(TrueTypeFont font, string name)
    {
        private readonly SortedDictionary<int, string> _characters = [];

        public TrueTypeFont Font { get; } = font;
        public string Name { get; } = name;

        public int Use(Rune character)
        {
            var glyph = Font.Glyph(character.Value);
            _characters.TryAdd(glyph, character.ToString());
            return glyph;
        }

        public int Write(PdfFile file)
        {
            // Alt küme olduğunu belirten altı harfli önek PDF standardının gereğidir.
            var number = int.Parse(Name[1..]);
            var tag = new string(Enumerable.Range(0, 6).Select(i => (char)('A' + number / (int)Math.Pow(26, i) % 26)).ToArray());
            var baseName = $"{tag}+{new string((Font.Family + "-" + Font.Style).Where(c => char.IsAsciiLetterOrDigit(c) || c == '-').ToArray())}";
            double Scale(double value) => value * 1000 / Font.UnitsPerEm;

            var data = Font.Subset(_characters.Keys);
            var fontFile = file.AddStream($"/Length1 {data.Length}", data);
            var descriptor = file.Add(
                $"<< /Type /FontDescriptor /FontName /{baseName} /Flags {(Font.IsItalic ? 96 : 32)} " +
                $"/FontBBox [{string.Join(' ', Font.Box.Select(value => PdfFile.Number(Scale(value))))}] /ItalicAngle {PdfFile.Number(Font.ItalicAngle)} " +
                $"/Ascent {PdfFile.Number(Scale(Font.Ascent))} /Descent {PdfFile.Number(-Scale(Font.Descent))} " +
                $"/CapHeight {PdfFile.Number(Scale(Font.CapHeight))} /StemV {(Font.IsBold ? 140 : 80)} /FontFile2 {fontFile} 0 R >>");
            var widths = string.Join(' ', _characters.Keys.Select(glyph => $"{glyph} [{PdfFile.Number(Font.Width(glyph))}]"));
            var descendant = file.Add(
                $"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{baseName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> " +
                $"/FontDescriptor {descriptor} 0 R /DW 1000 /W [{widths}] /CIDToGIDMap /Identity >>");
            var unicode = file.AddStream("", Encoding.ASCII.GetBytes(UnicodeMap()));
            return file.Add(
                $"<< /Type /Font /Subtype /Type0 /BaseFont /{baseName} /Encoding /Identity-H /DescendantFonts [{descendant} 0 R] /ToUnicode {unicode} 0 R >>");
        }

        /// <summary>Kopyalama ve aramanın çalışması için harf numarasından metne eşleme.</summary>
        private string UnicodeMap()
        {
            var map = new StringBuilder(
                "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
                "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
                "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n");
            foreach (var chunk in _characters.Where(item => item.Key != 0).Chunk(100))
            {
                map.Append(chunk.Length).Append(" beginbfchar\n");
                foreach (var (glyph, text) in chunk)
                {
                    map.Append($"<{glyph:X4}> <{Convert.ToHexString(Encoding.BigEndianUnicode.GetBytes(text))}>\n");
                }

                map.Append("endbfchar\n");
            }

            return map.Append("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend").ToString();
        }
    }
}
