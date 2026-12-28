using System.Buffers.Binary;
using System.Text;

namespace FrxPdf;

/// <summary>TrueType yazı tipini okur ve yalnızca kullanılan harfleri içeren bir kopyasını üretir.</summary>
internal sealed class TrueTypeFont
{
    private readonly byte[] _data;
    private readonly Dictionary<string, (int Offset, int Length)> _tables = [];
    private readonly int _cmap;
    private readonly int _cmapFormat;
    private readonly int _glyphCount;
    private readonly int _metricCount;
    private readonly bool _longOffsets;

    private TrueTypeFont(byte[] data, int start)
    {
        _data = data;
        for (int i = 0, count = U16(start + 4); i < count; i++)
        {
            var record = start + 12 + i * 16;
            _tables[Encoding.ASCII.GetString(data, record, 4)] = ((int)U32(record + 8), (int)U32(record + 12));
        }

        foreach (var (language, name, value) in ReadNames())
        {
            // 1033: İngilizce; System.Drawing ve şablonlar yazı tipini bu adla anar.
            if (name == 1 && (Family.Length == 0 || language == 1033)) Family = value;
            if (name == 2 && (Style.Length == 0 || language == 1033)) Style = value;
        }

        if (!_tables.ContainsKey("glyf") || !_tables.ContainsKey("cmap")) return;

        var head = _tables["head"].Offset;
        UnitsPerEm = U16(head + 18);
        Box = [S16(head + 36), S16(head + 38), S16(head + 40), S16(head + 42)];
        _longOffsets = U16(head + 50) != 0;
        var macStyle = U16(head + 44);
        IsBold = (macStyle & 1) != 0;
        IsItalic = (macStyle & 2) != 0;
        _glyphCount = U16(_tables["maxp"].Offset + 4);

        var hhea = _tables["hhea"].Offset;
        Ascent = S16(hhea + 4);
        Descent = -S16(hhea + 6);
        LineGap = S16(hhea + 8);
        _metricCount = U16(hhea + 34);
        CapHeight = Ascent;
        if (_tables.TryGetValue("OS/2", out var os2))
        {
            // Üretici gömmeyi yasaklamışsa yazı tipi kullanılmaz.
            CanEmbed = (U16(os2.Offset + 8) & 0x000F) != 0x0002;
            var useTypographic = (U16(os2.Offset + 62) & 0x80) != 0;
            Ascent = useTypographic ? S16(os2.Offset + 68) : U16(os2.Offset + 74);
            Descent = useTypographic ? -S16(os2.Offset + 70) : U16(os2.Offset + 76);
            LineGap = useTypographic ? S16(os2.Offset + 72) : Math.Max(0, S16(hhea + 8) - (Ascent + Descent - (S16(hhea + 4) - S16(hhea + 6))));
            if (U16(os2.Offset) >= 2) CapHeight = S16(os2.Offset + 88);
        }

        if (_tables.TryGetValue("post", out var post))
        {
            ItalicAngle = (int)U32(post.Offset + 4) / 65536.0;
            UnderlinePosition = S16(post.Offset + 8);
            UnderlineThickness = S16(post.Offset + 10);
        }

        (_cmap, _cmapFormat) = FindCharacterMap();
        IsUsable = CanEmbed && _cmap != 0;
    }

    public string Family { get; } = "";
    public string Style { get; } = "";
    public bool IsBold { get; }
    public bool IsItalic { get; }
    public bool IsUsable { get; }
    public bool CanEmbed { get; } = true;
    public int UnitsPerEm { get; } = 1000;
    public int[] Box { get; } = [0, 0, 0, 0];
    public int Ascent { get; }
    public int Descent { get; }
    public int LineGap { get; }
    public int CapHeight { get; }
    public double ItalicAngle { get; }
    public int UnderlinePosition { get; } = -100;
    public int UnderlineThickness { get; } = 50;

    /// <summary>Dosyadaki yazı tiplerini döndürür; .ttc birden çok yazı tipi taşır.</summary>
    public static IEnumerable<TrueTypeFont> Read(byte[] data)
    {
        if (data.Length < 12) return [];
        var tag = BinaryPrimitives.ReadUInt32BigEndian(data);
        if (tag == 0x74746366) // ttcf
        {
            var count = (int)BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(8));
            return Enumerable.Range(0, count)
                .Select(i => new TrueTypeFont(data, (int)BinaryPrimitives.ReadUInt32BigEndian(data.AsSpan(12 + i * 4))))
                .ToList();
        }

        return tag is 0x00010000 or 0x74727565 ? [new TrueTypeFont(data, 0)] : [];
    }

    /// <summary>
    /// Harf çizimleri olmadan yalnızca ad ve ölçü tablolarını okur; yüzlerce yazı tipini tararken
    /// dosyaların tamamını belleğe almamak içindir.
    /// </summary>
    public static IEnumerable<TrueTypeFont> ReadHeaders(string path)
    {
        using var file = File.OpenHandle(path);
        byte[] Part(long offset, int length)
        {
            var part = new byte[length];
            return RandomAccess.Read(file, part, offset) == length ? part : throw new IOException("Yazı tipi dosyası eksik.");
        }

        var start = Part(0, 12);
        var tag = BinaryPrimitives.ReadUInt32BigEndian(start);
        long[] fonts = tag switch
        {
            0x74746366 => [.. Part(12, (int)BinaryPrimitives.ReadUInt32BigEndian(start.AsSpan(8)) * 4).Chunk(4).Select(item => (long)BinaryPrimitives.ReadUInt32BigEndian(item))],
            0x00010000 or 0x74727565 => [0],
            _ => []
        };
        var result = new List<TrueTypeFont>();
        foreach (var font in fonts)
        {
            var directory = Part(font, 12 + BinaryPrimitives.ReadUInt16BigEndian(Part(font + 4, 2)) * 16);
            using var compact = new MemoryStream();
            compact.Write(directory);
            for (var record = 12; record < directory.Length; record += 16)
            {
                var name = Encoding.ASCII.GetString(directory, record, 4);
                if (name is not ("name" or "head" or "maxp" or "hhea" or "OS/2" or "post" or "cmap")) continue;
                var table = Part(BinaryPrimitives.ReadUInt32BigEndian(directory.AsSpan(record + 8)), (int)BinaryPrimitives.ReadUInt32BigEndian(directory.AsSpan(record + 12)));
                BinaryPrimitives.WriteUInt32BigEndian(directory.AsSpan(record + 8), (uint)compact.Length);
                compact.Write(table);
            }

            compact.Position = 0;
            compact.Write(directory);
            result.Add(new TrueTypeFont(compact.ToArray(), 0));
        }

        return result;
    }

    /// <summary>Karakterin harf numarası; yazı tipinde yoksa 0.</summary>
    public int Glyph(int character)
    {
        if (_cmapFormat == 12)
        {
            int low = 0, high = (int)U32(_cmap + 12) - 1;
            while (low <= high)
            {
                var middle = (low + high) / 2;
                var group = _cmap + 16 + middle * 12;
                if (character < U32(group)) high = middle - 1;
                else if (character > U32(group + 4)) low = middle + 1;
                else return (int)(U32(group + 8) + (uint)character - U32(group));
            }

            return 0;
        }

        if (character > 0xFFFF) return 0;
        var segments = U16(_cmap + 6) / 2;
        var ends = _cmap + 14;
        var starts = ends + segments * 2 + 2;
        for (var i = 0; i < segments; i++)
        {
            if (character > U16(ends + i * 2)) continue;
            var first = U16(starts + i * 2);
            if (character < first) return 0;
            var delta = U16(starts + (segments + i) * 2);
            var rangeAddress = starts + (segments * 2 + i) * 2;
            var range = U16(rangeAddress);
            if (range == 0) return (character + delta) & 0xFFFF;
            var glyph = U16(rangeAddress + range + (character - first) * 2);
            return glyph == 0 ? 0 : (glyph + delta) & 0xFFFF;
        }

        return 0;
    }

    /// <summary>Harfin em'in binde biri cinsinden genişliği.</summary>
    public double Width(int glyph) =>
        U16(_tables["hmtx"].Offset + Math.Min(glyph, _metricCount - 1) * 4) * 1000.0 / UnitsPerEm;

    /// <summary>Harf numaraları korunur; kullanılmayan harflerin çizimi boşaltılır.</summary>
    public byte[] Subset(IEnumerable<int> used)
    {
        var glyf = _tables["glyf"].Offset;
        var glyphs = new SortedSet<int>(used) { 0 };
        var waiting = new Queue<int>(glyphs);
        while (waiting.TryDequeue(out var glyph))
        {
            foreach (var part in Components(glyph))
            {
                if (glyphs.Add(part)) waiting.Enqueue(part);
            }
        }

        using var outlines = new MemoryStream();
        var last = glyphs.Max;
        var offsets = new byte[(last + 2) * 4];
        for (var glyph = 0; glyph <= last; glyph++)
        {
            BinaryPrimitives.WriteUInt32BigEndian(offsets.AsSpan(glyph * 4), (uint)outlines.Length);
            if (!glyphs.Contains(glyph)) continue;
            var (start, end) = Location(glyph);
            outlines.Write(_data, glyf + start, end - start);
            while (outlines.Length % 4 != 0) outlines.WriteByte(0);
        }

        BinaryPrimitives.WriteUInt32BigEndian(offsets.AsSpan((last + 1) * 4), (uint)outlines.Length);

        var head = Table("head");
        head.AsSpan(8, 4).Clear();
        BinaryPrimitives.WriteUInt16BigEndian(head.AsSpan(50), 1);
        var maxp = Table("maxp");
        BinaryPrimitives.WriteUInt16BigEndian(maxp.AsSpan(4), (ushort)(last + 1));
        var hhea = Table("hhea");
        var metrics = Math.Min(_metricCount, last + 1);
        BinaryPrimitives.WriteUInt16BigEndian(hhea.AsSpan(34), (ushort)metrics);
        var hmtx = Table("hmtx")[..Math.Min(_tables["hmtx"].Length, metrics * 4 + (last + 1 - metrics) * 2)];

        var tables = new SortedDictionary<string, byte[]>(StringComparer.Ordinal)
        {
            ["head"] = head, ["hhea"] = hhea, ["hmtx"] = hmtx, ["maxp"] = maxp, ["loca"] = offsets, ["glyf"] = outlines.ToArray()
        };
        foreach (var name in new[] { "cvt ", "fpgm", "prep" })
        {
            if (_tables.ContainsKey(name)) tables[name] = Table(name);
        }

        return Assemble(tables);
    }

    private static byte[] Assemble(SortedDictionary<string, byte[]> tables)
    {
        var headerSize = 12 + tables.Count * 16;
        var file = new byte[headerSize + tables.Values.Sum(table => (table.Length + 3) & ~3)];
        var power = (int)Math.Log2(tables.Count);
        BinaryPrimitives.WriteUInt32BigEndian(file, 0x00010000);
        BinaryPrimitives.WriteUInt16BigEndian(file.AsSpan(4), (ushort)tables.Count);
        BinaryPrimitives.WriteUInt16BigEndian(file.AsSpan(6), (ushort)(16 << power));
        BinaryPrimitives.WriteUInt16BigEndian(file.AsSpan(8), (ushort)power);
        BinaryPrimitives.WriteUInt16BigEndian(file.AsSpan(10), (ushort)(tables.Count * 16 - (16 << power)));
        int record = 12, position = headerSize, headPosition = 0;
        foreach (var (name, table) in tables)
        {
            table.CopyTo(file, position);
            Encoding.ASCII.GetBytes(name, file.AsSpan(record));
            BinaryPrimitives.WriteUInt32BigEndian(file.AsSpan(record + 4), Checksum(file.AsSpan(position, (table.Length + 3) & ~3)));
            BinaryPrimitives.WriteUInt32BigEndian(file.AsSpan(record + 8), (uint)position);
            BinaryPrimitives.WriteUInt32BigEndian(file.AsSpan(record + 12), (uint)table.Length);
            if (name == "head") headPosition = position;
            record += 16;
            position += (table.Length + 3) & ~3;
        }

        BinaryPrimitives.WriteUInt32BigEndian(file.AsSpan(headPosition + 8), unchecked(0xB1B0AFBA - Checksum(file)));
        return file;
    }

    private static uint Checksum(ReadOnlySpan<byte> data)
    {
        uint sum = 0;
        for (var i = 0; i < data.Length; i += 4) sum = unchecked(sum + BinaryPrimitives.ReadUInt32BigEndian(data[i..]));
        return sum;
    }

    /// <summary>Birleşik harfin (ör. "Ş") kullandığı parçalar.</summary>
    private IEnumerable<int> Components(int glyph)
    {
        var (start, end) = Location(glyph);
        var position = _tables["glyf"].Offset + start;
        if (end <= start || S16(position) >= 0) yield break;
        position += 10;
        int flags;
        do
        {
            flags = U16(position);
            yield return U16(position + 2);
            position += 4 + ((flags & 1) != 0 ? 4 : 2) + ((flags & 8) != 0 ? 2 : (flags & 0x40) != 0 ? 4 : (flags & 0x80) != 0 ? 8 : 0);
        } while ((flags & 0x20) != 0);
    }

    private (int Start, int End) Location(int glyph)
    {
        if (glyph >= _glyphCount) return (0, 0);
        var loca = _tables["loca"].Offset;
        return _longOffsets
            ? ((int)U32(loca + glyph * 4), (int)U32(loca + glyph * 4 + 4))
            : (U16(loca + glyph * 2) * 2, U16(loca + glyph * 2 + 2) * 2);
    }

    private (int Offset, int Format) FindCharacterMap()
    {
        var table = _tables["cmap"].Offset;
        var best = (Offset: 0, Format: 0);
        for (int i = 0, count = U16(table + 2); i < count; i++)
        {
            var record = table + 4 + i * 8;
            int platform = U16(record), encoding = U16(record + 2);
            if (platform != 0 && (platform != 3 || encoding is not (1 or 10))) continue;
            var offset = table + (int)U32(record + 4);
            var format = U16(offset);
            if (format == 12 || (format == 4 && best.Format == 0)) best = (offset, format);
        }

        return best;
    }

    private IEnumerable<(int Language, int Name, string Value)> ReadNames()
    {
        if (!_tables.TryGetValue("name", out var table)) yield break;
        var strings = table.Offset + U16(table.Offset + 4);
        for (int i = 0, count = U16(table.Offset + 2); i < count; i++)
        {
            var record = table.Offset + 6 + i * 12;
            if (U16(record) != 3 || U16(record + 6) > 2) continue;
            yield return (U16(record + 4), U16(record + 6),
                Encoding.BigEndianUnicode.GetString(_data, strings + U16(record + 10), U16(record + 8)));
        }
    }

    private byte[] Table(string name) => _data.AsSpan(_tables[name].Offset, _tables[name].Length).ToArray();
    private int U16(int offset) => BinaryPrimitives.ReadUInt16BigEndian(_data.AsSpan(offset));
    private int S16(int offset) => BinaryPrimitives.ReadInt16BigEndian(_data.AsSpan(offset));
    private uint U32(int offset) => BinaryPrimitives.ReadUInt32BigEndian(_data.AsSpan(offset));
}
