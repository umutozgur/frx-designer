namespace FrxPdf;

/// <summary>Bilgisayardaki TrueType yazı tiplerini ada ve biçeme göre bulur.</summary>
internal static class FontCatalog
{
    // Aynı harf genişliklerine sahip ücretsiz karşılıklar; Linux sunucuda asıl yazı tipi bulunmaz.
    private static readonly Dictionary<string, string[]> Alternatives = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Arial"] = ["Liberation Sans", "Arimo"],
        ["Helvetica"] = ["Arial", "Liberation Sans"],
        ["Times New Roman"] = ["Liberation Serif", "Tinos"],
        ["Courier New"] = ["Liberation Mono", "Cousine"],
        ["Calibri"] = ["Carlito"],
        ["Cambria"] = ["Caladea"]
    };

    // Yazı tipinde olmayan harf (ör. ₺, ✓, Çince) sırayla bunlarda aranır.
    private static readonly string[] Fallbacks =
    [
        "Arial", "Liberation Sans", "Segoe UI", "DejaVu Sans", "Segoe UI Symbol", "Noto Sans", "Noto Sans Symbols",
        "Microsoft YaHei", "Yu Gothic", "Malgun Gothic", "Noto Sans CJK SC"
    ];

    private static readonly Lazy<Dictionary<(string Family, bool Bold, bool Italic), string>> Files = new(Scan);
    private static readonly Dictionary<(string, bool, bool), TrueTypeFont?> Loaded = [];
    private static readonly Lock Gate = new();

    public static TrueTypeFont Find(string family, bool bold, bool italic) =>
        Match(family, bold, italic)
        ?? Alternatives.GetValueOrDefault(family, []).Concat(Fallbacks).Select(name => Match(name, bold, italic)).FirstOrDefault(font => font is not null)
        ?? Files.Value.Keys.Select(key => Load(key)).FirstOrDefault(font => font is not null)
        ?? throw new InvalidOperationException("PDF için kullanılabilir yazı tipi bulunamadı. Linux'ta 'fonts-liberation' ve 'fonts-dejavu-core' paketlerini kurun.");

    public static TrueTypeFont? FindWithGlyph(int character, bool bold, bool italic) =>
        Fallbacks.Select(name => Match(name, bold, italic)).FirstOrDefault(font => font is not null && font.Glyph(character) != 0);

    private static TrueTypeFont? Match(string family, bool bold, bool italic)
    {
        (bool, bool)[] styles = [(bold, italic), (bold, false), (false, italic), (false, false), (true, false), (true, true)];
        return styles.Select(style => Load((family.ToLowerInvariant(), style.Item1, style.Item2))).FirstOrDefault(font => font is not null);
    }

    private static TrueTypeFont? Load((string Family, bool Bold, bool Italic) key)
    {
        if (!Files.Value.TryGetValue(key, out var file)) return null;
        lock (Gate)
        {
            if (!Loaded.TryGetValue(key, out var font))
            {
                font = Read(file, name => TrueTypeFont.Read(File.ReadAllBytes(name))).FirstOrDefault(item => item.IsUsable && Key(item) == key);
                Loaded[key] = font;
            }

            return font;
        }
    }

    private static Dictionary<(string, bool, bool), string> Scan()
    {
        string[] folders =
        [
            Environment.GetFolderPath(Environment.SpecialFolder.Fonts),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Windows", "Fonts"),
            "/usr/share/fonts", "/usr/local/share/fonts",
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".fonts"),
            "/Library/Fonts", "/System/Library/Fonts"
        ];
        var options = new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true };
        var files = new Dictionary<(string, bool, bool), string>();
        foreach (var file in folders.Where(folder => folder.Length > 0 && Directory.Exists(folder)).Distinct()
                     .SelectMany(folder => Directory.EnumerateFiles(folder, "*.tt?", options)).Order(StringComparer.Ordinal))
        {
            foreach (var font in Read(file, TrueTypeFont.ReadHeaders).Where(font => font.IsUsable)) files.TryAdd(Key(font), file);
        }

        return files;
    }

    private static (string, bool, bool) Key(TrueTypeFont font) => (font.Family.ToLowerInvariant(), font.IsBold, font.IsItalic);

    // Bozuk bir yazı tipi dosyası raporu durdurmaz.
    private static IEnumerable<TrueTypeFont> Read(string file, Func<string, IEnumerable<TrueTypeFont>> read)
    {
        try
        {
            return read(file);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or ArgumentException or KeyNotFoundException or OverflowException or IndexOutOfRangeException)
        {
            return [];
        }
    }
}
