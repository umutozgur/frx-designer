using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Numerics;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using FastReport;
using static FrxPdf.PdfFile;
using Matrix = System.Drawing.Drawing2D.Matrix;

namespace FrxPdf;

/// <summary>
/// FastReport nesnelerinin çizimini PDF sayfa içeriğine çevirir. Ölçümler, raporun yerleşimini hesaplayan
/// ekran çizim yüzeyine yaptırılır; böylece satırlar önizlemedeki ve hesaplanan yüksekliklerdeki yerden bölünür.
/// </summary>
internal sealed class PdfGraphics : IGraphics
{
    private sealed record State(Matrix3x2 Transform, ClipPath? Clip) : IGraphicsState;

    /// <summary>İç içe kırpma alanları; <c>Path</c> sayfa koordinatındaki PDF yoludur.</summary>
    private sealed record ClipPath(ClipPath? Outer, string Path);

    private const double RasterDpi = 200;

    private readonly PdfFile _file;
    private readonly PdfFonts _fonts;
    private readonly PdfImages _images;
    private readonly StringBuilder _content = new();
    private readonly SortedDictionary<int, string> _opacities = [];
    private readonly Dictionary<string, int> _usedImages = [];
    private readonly ConditionalWeakTable<Region, State> _regions = [];
    private readonly Bitmap _surface = new(1, 1);
    private readonly Graphics _screen;
    private readonly IGraphics _measure;
    private State _state;
    private ClipPath? _openClip;
    private (int End, int Color) _joinable;

    /// <param name="page">Rapor pikselinden (1/96 inç, sol üst) PDF noktasına (1/72 inç, sol alt) dönüşüm.</param>
    public PdfGraphics(PdfFile file, PdfFonts fonts, PdfImages images, Matrix3x2 page)
    {
        (_file, _fonts, _images) = (file, fonts, images);
        _surface.SetResolution(96, 96);
        _screen = Graphics.FromImage(_surface);
        _measure = GdiGraphics.FromGraphics(_screen);
        Page = page;
        _state = new State(Matrix3x2.Identity, null);
    }

    private Matrix3x2 Page { get; }
    private Matrix3x2 Full => _state.Transform * Page;

    /// <summary>Sayfanın çizim komutları ve kullandığı kaynaklar.</summary>
    public (byte[] Content, string Resources) Finish()
    {
        if (_openClip is not null) _content.Append("Q\n");
        _openClip = null;
        var opacities = string.Concat(_opacities.Values);
        var images = string.Concat(_usedImages.Select(image => $"/{image.Key} {image.Value} 0 R "));
        return (Encoding.ASCII.GetBytes(_content.ToString()), $"/ExtGState << {opacities}>> /XObject << {images}>>");
    }

    public void Dispose()
    {
        _measure.Dispose();
        _screen.Dispose();
        _surface.Dispose();
    }

    // ---------------------------------------------------------------- metin

    public void DrawString(string text, Font font, Brush brush, float left, float top) =>
        DrawText(text, font, brush, new RectangleF(left, top, 0, 0), null);

    public void DrawString(string text, Font font, Brush brush, float left, float top, StringFormat format) =>
        DrawText(text, font, brush, new RectangleF(left, top, 0, 0), format);

    public void DrawString(string text, Font font, Brush brush, PointF point, StringFormat format) =>
        DrawText(text, font, brush, new RectangleF(point, SizeF.Empty), format);

    public void DrawString(string text, Font font, Brush brush, RectangleF area) => DrawText(text, font, brush, area, null);

    public void DrawString(string text, Font font, Brush brush, RectangleF area, StringFormat format) => DrawText(text, font, brush, area, format);

    private void DrawText(string? text, Font font, Brush brush, RectangleF area, StringFormat? format)
    {
        if (string.IsNullOrEmpty(text)) return;
        var size = font.Unit switch
        {
            GraphicsUnit.Pixel or GraphicsUnit.World => font.Size,
            _ => font.SizeInPoints * 96 / 72
        };
        var main = _fonts.Get(FontCatalog.Find(font.Name, font.Bold, font.Italic));
        var metrics = main.Font;
        double unit = size / metrics.UnitsPerEm;
        double lineHeight = (metrics.Ascent + metrics.Descent + metrics.LineGap) * unit;
        var flags = format?.FormatFlags ?? 0;
        var bounded = area.Width > 0;
        var lines = bounded && (flags & StringFormatFlags.NoWrap) == 0
            ? Wrap(text, font, area.Width, (float)lineHeight, format)
            : [.. text.ReplaceLineEndings("\n").Split('\n')];
        if (area.Height > 0 && (flags & StringFormatFlags.LineLimit) != 0)
        {
            lines = lines[..Math.Clamp((int)((area.Height + 0.5) / lineHeight), 0, lines.Count)];
        }

        // GDI+ metnin iki yanında em'in altıda biri kadar boşluk bırakır; tipografik biçimde bırakmaz.
        var tight = format is not null && (flags & StringFormatFlags.FitBlackBox) != 0 && (flags & StringFormatFlags.LineLimit) != 0;
        var padding = tight ? 0 : size / 6;
        var free = area.Height - lines.Count * lineHeight;
        var top = area.Top + (area.Height <= 0 ? 0 : format?.LineAlignment switch
        {
            StringAlignment.Center => free / 2,
            StringAlignment.Far => free,
            _ => 0
        });

        var saved = _state;
        if (bounded && area.Height > 0 && (flags & StringFormatFlags.NoClip) == 0) SetClip(area, CombineMode.Intersect);
        var color = (brush as SolidBrush)?.Color ?? BrushColor(brush);
        foreach (var line in lines)
        {
            var content = line.TrimEnd();
            if (content.Length > 0)
            {
                var runs = Runs(content, main, font.Bold, font.Italic);
                var width = runs.Sum(run => run.Width) * size / 1000;
                var room = area.Width - 2 * padding;
                // Ekran ölçümü harfleri yuvarladığından sığdırılan satır gerçekte az daha geniş olabilir.
                var squeeze = bounded && room > 0 && width > room && width < room * 1.15 ? room / width : 1;
                width *= squeeze;
                var rightToLeft = (flags & StringFormatFlags.DirectionRightToLeft) != 0;
                var alignment = format?.Alignment ?? StringAlignment.Near;
                if (rightToLeft && alignment != StringAlignment.Center) alignment = alignment == StringAlignment.Near ? StringAlignment.Far : StringAlignment.Near;
                var left = area.Left + alignment switch
                {
                    StringAlignment.Center => (area.Width - width) / 2,
                    StringAlignment.Far => area.Width - width - padding,
                    _ => padding
                };
                DrawLine(runs, font, metrics, color, left, top + metrics.Ascent * unit, size, squeeze, width);
            }

            top += lineHeight;
        }

        _state = saved;
    }

    private void DrawLine(List<Run> runs, Font font, TrueTypeFont metrics, Color color, double left, double baseline, float size, double squeeze, double width)
    {
        Begin();
        Fill(color);
        _content.Append("BT\n");
        var x = left;
        foreach (var run in runs)
        {
            // Yazı tipinin kalın ya da eğik biçimi yoksa benzetilir.
            var slant = font.Italic && !run.Font.Font.IsItalic ? 0.21f : 0;
            var bold = font.Bold && !run.Font.Font.IsBold;
            if (bold) _content.Append($"2 Tr {Number(size * 0.75 / 30)} w {Rgb(color)} RG ");
            var matrix = new Matrix3x2((float)squeeze, 0, slant, 1, 0, 0) * new Matrix3x2(1, 0, 0, -1, (float)x, (float)baseline) * Full;
            _content.Append($"/{run.Font.Name} {Number(size)} Tf {Format(matrix)} Tm <{run.Glyphs}> Tj\n");
            if (bold) _content.Append("0 Tr ");
            x += run.Width * size / 1000 * squeeze;
        }

        _content.Append("ET\n");
        double unit = size / metrics.UnitsPerEm, thickness = Math.Max(metrics.UnderlineThickness * unit, 0.5);
        if (font.Underline) FillBox(left, baseline - metrics.UnderlinePosition * unit, width, thickness);
        if (font.Strikeout) FillBox(left, baseline - metrics.CapHeight * unit * 0.4, width, thickness);
    }

    private sealed record Run(PdfFonts.Entry Font, string Glyphs, double Width);

    /// <summary>Metni yazı tipine göre parçalar; asıl yazı tipinde olmayan harf başka bir yazı tipinden alınır.</summary>
    private List<Run> Runs(string text, PdfFonts.Entry main, bool bold, bool italic)
    {
        var runs = new List<Run>();
        var glyphs = new StringBuilder();
        var current = main;
        double width = 0;
        foreach (var rune in text.Replace('\t', ' ').EnumerateRunes())
        {
            if (Rune.IsControl(rune)) continue;
            var font = main;
            if (main.Font.Glyph(rune.Value) == 0 && FontCatalog.FindWithGlyph(rune.Value, bold, italic) is { } other) font = _fonts.Get(other);
            if (font != current && glyphs.Length > 0)
            {
                runs.Add(new Run(current, glyphs.ToString(), width));
                glyphs.Clear();
                width = 0;
            }

            current = font;
            var glyph = font.Use(rune);
            glyphs.Append(glyph.ToString("X4"));
            width += font.Font.Width(glyph);
        }

        if (glyphs.Length > 0) runs.Add(new Run(current, glyphs.ToString(), width));
        return runs;
    }

    private List<string> Wrap(string text, Font font, float width, float lineHeight, StringFormat? format)
    {
        using var measuring = format is null ? new StringFormat() : (StringFormat)format.Clone();
        measuring.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces;
        measuring.Alignment = measuring.LineAlignment = StringAlignment.Near;
        measuring.Trimming = StringTrimming.Word;
        var lines = new List<string>();
        foreach (var paragraph in text.ReplaceLineEndings("\n").Split('\n'))
        {
            var rest = paragraph;
            while (rest.Length > 0)
            {
                _measure.MeasureString(rest, font, new SizeF(width, lineHeight * 1.2f), measuring, out var fitted, out _);
                fitted = Math.Clamp(fitted, 1, rest.Length);
                // Ölçüm kelimenin ortasında bıraktıysa ve öncesinde boşluk varsa oradan bölünür.
                if (fitted < rest.Length && rest[fitted] != ' ' && rest[fitted - 1] is not (' ' or '-') && rest.LastIndexOf(' ', fitted - 1) is > 0 and var space) fitted = space + 1;
                if (fitted < rest.Length && char.IsLowSurrogate(rest[fitted])) fitted++;
                lines.Add(rest[..fitted]);
                rest = rest[fitted..].TrimStart(' ');
            }

            if (paragraph.Length == 0) lines.Add("");
        }

        return lines;
    }

    // ---------------------------------------------------------------- çizgi ve dolgu

    public void DrawLine(Pen pen, float x1, float y1, float x2, float y2) => Stroke(pen, $"{Point(x1, y1)} m {Point(x2, y2)} l");
    public void DrawLine(Pen pen, PointF from, PointF to) => DrawLine(pen, from.X, from.Y, to.X, to.Y);
    public void DrawLines(Pen pen, PointF[] points) => Stroke(pen, Polygon(points));
    public void DrawPolygon(Pen pen, PointF[] points) => Stroke(pen, Polygon(points) + " h");
    public void DrawPolygon(Pen pen, Point[] points) => DrawPolygon(pen, Convert(points));
    public void DrawRectangle(Pen pen, float left, float top, float width, float height) => Stroke(pen, Box(left, top, width, height));
    public void DrawRectangle(Pen pen, Rectangle area) => DrawRectangle(pen, area.X, area.Y, area.Width, area.Height);
    public void DrawPath(Pen pen, GraphicsPath path) => Stroke(pen, PathOf(path));
    public void DrawEllipse(Pen pen, float left, float top, float width, float height) => Stroke(pen, Build(path => path.AddEllipse(left, top, width, height)));
    public void DrawEllipse(Pen pen, RectangleF area) => DrawEllipse(pen, area.X, area.Y, area.Width, area.Height);
    public void DrawArc(Pen pen, float x, float y, float width, float height, float start, float sweep) => Stroke(pen, Build(path => path.AddArc(x, y, width, height, start, sweep)));
    public void DrawPie(Pen pen, float x, float y, float width, float height, float start, float sweep) => Stroke(pen, Build(path => path.AddPie(x, y, width, height, start, sweep)));
    public void DrawCurve(Pen pen, PointF[] points, int offset, int segments, float tension) => Stroke(pen, Build(path => path.AddCurve(points, offset, segments, tension)));

    public void FillRectangle(Brush brush, float left, float top, float width, float height) => Paint(brush, Box(left, top, width, height), new RectangleF(left, top, width, height));
    public void FillRectangle(Brush brush, RectangleF area) => FillRectangle(brush, area.X, area.Y, area.Width, area.Height);
    public void FillEllipse(Brush brush, float left, float top, float width, float height) => Paint(brush, Build(path => path.AddEllipse(left, top, width, height)), new RectangleF(left, top, width, height));
    public void FillEllipse(Brush brush, RectangleF area) => FillEllipse(brush, area.X, area.Y, area.Width, area.Height);
    public void FillPie(Brush brush, float x, float y, float width, float height, float start, float sweep) => Paint(brush, Build(path => path.AddPie(x, y, width, height, start, sweep)), new RectangleF(x, y, width, height));
    public void FillPolygon(Brush brush, PointF[] points) => Paint(brush, Polygon(points) + " h", Bounds(points), evenOdd: true);
    public void FillPolygon(Brush brush, Point[] points) => FillPolygon(brush, Convert(points));
    public void FillPath(Brush brush, GraphicsPath path) => Paint(brush, PathOf(path), path.GetBounds(), path.FillMode == FillMode.Alternate);

    public void FillRegion(Brush brush, Region region)
    {
        using var identity = new Matrix();
        foreach (var part in region.GetRegionScans(identity)) FillRectangle(brush, part);
    }

    public void FillAndDrawPath(Pen pen, Brush brush, GraphicsPath path) { FillPath(brush, path); DrawPath(pen, path); }
    public void FillAndDrawEllipse(Pen pen, Brush brush, RectangleF area) { FillEllipse(brush, area); DrawEllipse(pen, area); }
    public void FillAndDrawEllipse(Pen pen, Brush brush, float left, float top, float width, float height) => FillAndDrawEllipse(pen, brush, new RectangleF(left, top, width, height));
    public void FillAndDrawPolygon(Pen pen, Brush brush, Point[] points) => FillAndDrawPolygon(pen, brush, Convert(points));
    public void FillAndDrawPolygon(Pen pen, Brush brush, PointF[] points) { FillPolygon(brush, points); DrawPolygon(pen, points); }
    public void FillAndDrawRectangle(Pen pen, Brush brush, float left, float top, float width, float height) { FillRectangle(brush, left, top, width, height); DrawRectangle(pen, left, top, width, height); }

    private void Stroke(Pen pen, string path)
    {
        if (pen.Color.A == 0 || path.Length == 0) return;
        Begin();
        var scale = Math.Sqrt(Math.Abs(Full.GetDeterminant()));
        var width = Math.Max(pen.Width * scale, 0.1);
        float[] dash = pen.DashStyle switch
        {
            DashStyle.Dash => [3, 1],
            DashStyle.Dot => [1, 1],
            DashStyle.DashDot => [3, 1, 1, 1],
            DashStyle.DashDotDot => [3, 1, 1, 1, 1, 1],
            DashStyle.Custom => pen.DashPattern,
            _ => []
        };
        var cap = pen.StartCap switch { LineCap.Round => 1, LineCap.Square => 2, _ => 0 };
        var join = pen.LineJoin switch { LineJoin.Round => 1, LineJoin.Bevel => 2, _ => 0 };
        Opacity(pen.Color.A);
        _content.Append($"{Rgb(pen.Color)} RG {Number(width)} w {cap} J {join} j [{string.Join(' ', dash.Select(part => Number(part * width)))}] 0 d {path} S\n");
    }

    private void Paint(Brush brush, string path, RectangleF bounds, bool evenOdd = false)
    {
        if (path.Length == 0) return;
        if (brush is SolidBrush solid)
        {
            if (solid.Color.A == 0) return;
            Begin();
            // Yan yana aynı renk kutular (QR kod) tek yol olur; ayrı basılınca aralarında ince çizgi görünür.
            if (!evenOdd && solid.Color.A == 255 && _joinable == (_content.Length, solid.Color.ToArgb()))
            {
                _content.Length -= " f\n".Length;
                _content.Append('\n').Append(path).Append(" f\n");
            }
            else
            {
                Fill(solid.Color);
                _content.Append(path).Append(evenOdd ? " f*\n" : " f\n");
            }

            if (!evenOdd) _joinable = (_content.Length, solid.Color.ToArgb());
            return;
        }

        // Geçişli ve desenli dolgular resme çizilir, biçimin sınırından kırpılır.
        if (bounds.Width <= 0 || bounds.Height <= 0) return;
        var saved = _state;
        _state = saved with { Clip = new ClipPath(saved.Clip, path + (evenOdd ? " W* n" : " W n")) };
        Rasterize(bounds, graphics => graphics.FillRectangle(brush, bounds));
        _state = saved;
    }

    /// <summary>GDI+ ile resme çizip sayfaya yerleştirir; PDF karşılığı olmayan çizimler içindir.</summary>
    private void Rasterize(RectangleF bounds, Action<Graphics> draw)
    {
        var scale = (float)Math.Min(RasterDpi / 96, 4000 / Math.Max(bounds.Width, bounds.Height));
        using var bitmap = new Bitmap(Math.Max(1, (int)Math.Ceiling(bounds.Width * scale)), Math.Max(1, (int)Math.Ceiling(bounds.Height * scale)), PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.ScaleTransform(bitmap.Width / bounds.Width, bitmap.Height / bounds.Height);
            graphics.TranslateTransform(-bounds.X, -bounds.Y);
            draw(graphics);
        }

        PlaceImage(_images.Add(bitmap), new Matrix3x2(bounds.Width, 0, 0, -bounds.Height, bounds.X, bounds.Bottom));
    }

    // ---------------------------------------------------------------- resim

    public void DrawImage(Image image, float x, float y) => DrawImage(image, x, y, image.Width, image.Height);
    public void DrawImage(Image image, RectangleF area) => DrawImage(image, area.X, area.Y, area.Width, area.Height);
    public void DrawImageUnscaled(Image image, Rectangle area) => DrawImage(image, area.X, area.Y);

    public void DrawImage(Image image, float x, float y, float width, float height) =>
        PlaceImage(_images.Add(image), new Matrix3x2(width, 0, 0, -height, x, y + height));

    /// <param name="points">Sol üst, sağ üst ve sol alt köşe.</param>
    public void DrawImage(Image image, PointF[] points) => PlaceImage(_images.Add(image), new Matrix3x2(
        points[1].X - points[0].X, points[1].Y - points[0].Y,
        points[0].X - points[2].X, points[0].Y - points[2].Y, points[2].X, points[2].Y));

    public void DrawImage(Image image, RectangleF target, RectangleF source, GraphicsUnit unit)
    {
        var saved = _state;
        SetClip(target, CombineMode.Intersect);
        float x = target.Width / source.Width, y = target.Height / source.Height;
        DrawImage(image, target.X - source.X * x, target.Y - source.Y * y, image.Width * x, image.Height * y);
        _state = saved;
    }

    public void DrawImage(Image image, Rectangle target, int x, int y, int width, int height, GraphicsUnit unit, ImageAttributes attributes) =>
        DrawImage(image, target, (float)x, y, width, height, unit, attributes);

    public void DrawImage(Image image, Rectangle target, float x, float y, float width, float height, GraphicsUnit unit, ImageAttributes attributes)
    {
        if (attributes is null) DrawImage(image, target, new RectangleF(x, y, width, height), unit);
        else Rasterize(target, graphics => graphics.DrawImage(image, target, x, y, width, height, unit, attributes));
    }

    private void PlaceImage((string Name, int Id) image, Matrix3x2 placement)
    {
        _usedImages[image.Name] = image.Id;
        Begin();
        Opacity(255);
        _content.Append($"q {Format(placement * Full)} cm /{image.Name} Do Q\n");
    }

    // ---------------------------------------------------------------- durum

    public IGraphicsState Save() => _state;
    public void Restore(IGraphicsState state) => _state = (State)state;
    public void TranslateTransform(float left, float top) => _state = _state with { Transform = Matrix3x2.CreateTranslation(left, top) * _state.Transform };
    public void ScaleTransform(float x, float y) => _state = _state with { Transform = Matrix3x2.CreateScale(x, y) * _state.Transform };
    public void RotateTransform(float angle) => _state = _state with { Transform = Matrix3x2.CreateRotation(angle * MathF.PI / 180) * _state.Transform };

    public void MultiplyTransform(Matrix matrix, MatrixOrder order) => _state = _state with
    {
        Transform = order == MatrixOrder.Prepend ? Convert(matrix) * _state.Transform : _state.Transform * Convert(matrix)
    };

    public Matrix Transform
    {
        get
        {
            var matrix = _state.Transform;
            return new Matrix(matrix.M11, matrix.M12, matrix.M21, matrix.M22, matrix.M31, matrix.M32);
        }
        set => _state = _state with { Transform = Convert(value) };
    }

    public void SetClip(RectangleF area) => SetClip(area, CombineMode.Replace);
    public void SetClip(RectangleF area, CombineMode mode) => AddClip(Box(area.X, area.Y, area.Width, area.Height) + " W n", mode);
    public void SetClip(GraphicsPath path, CombineMode mode) => AddClip(PathOf(path) + (path.FillMode == FillMode.Alternate ? " W* n" : " W n"), mode);
    public void ResetClip() => _state = _state with { Clip = null };

    private void AddClip(string path, CombineMode mode)
    {
        // Birleştirme ve dışarıda bırakma FastReport çizimlerinde kullanılmaz; PDF'te doğrudan karşılıkları da yoktur.
        if (mode is CombineMode.Replace or CombineMode.Intersect) _state = _state with { Clip = new ClipPath(mode == CombineMode.Replace ? null : _state.Clip, path) };
    }

    // Bölge nesnesi yalnızca kırpmayı saklayıp geri yüklemeye yarar.
    public Region Clip
    {
        get
        {
            var region = new Region();
            _regions.Add(region, _state);
            return region;
        }
        set
        {
            if (_regions.TryGetValue(value, out var state)) _state = _state with { Clip = state.Clip };
            else if (value.IsInfinite(_screen)) ResetClip();
            else SetClip(value.GetBounds(_screen), CombineMode.Replace);
        }
    }

    public bool IsClipEmpty => false;
    public bool IsVisible(RectangleF area) => true;

    public Graphics Graphics => _screen;
    public float DpiX => 96;
    public float DpiY => 96;
    public GraphicsUnit PageUnit { get; set; } = GraphicsUnit.Pixel;
    public TextRenderingHint TextRenderingHint { get; set; }
    public InterpolationMode InterpolationMode { get; set; }
    public SmoothingMode SmoothingMode { get; set; }
    public CompositingQuality CompositingQuality { get; set; }

    // ---------------------------------------------------------------- ölçüm

    public SizeF MeasureString(string text, Font font) => _measure.MeasureString(text, font);
    public SizeF MeasureString(string text, Font font, SizeF area) => _measure.MeasureString(text, font, area);
    public SizeF MeasureString(string text, Font font, int width, StringFormat format) => _measure.MeasureString(text, font, width, format);
    public SizeF MeasureString(string text, Font font, SizeF area, StringFormat format) => _measure.MeasureString(text, font, area, format);

    public void MeasureString(string text, Font font, SizeF area, StringFormat format, out int characters, out int lines) =>
        _measure.MeasureString(text, font, area, format, out characters, out lines);

    public Region[] MeasureCharacterRanges(string text, Font font, RectangleF area, StringFormat format) =>
        _measure.MeasureCharacterRanges(text, font, area, format);

    // ---------------------------------------------------------------- PDF yazımı

    /// <summary>Sıradaki çizim için geçerli kırpmayı açar.</summary>
    private void Begin()
    {
        if (ReferenceEquals(_openClip, _state.Clip)) return;
        if (_openClip is not null) _content.Append("Q\n");
        _openClip = _state.Clip;
        if (_openClip is null) return;
        _content.Append("q\n");
        var paths = new Stack<string>();
        for (var clip = _openClip; clip is not null; clip = clip.Outer) paths.Push(clip.Path);
        foreach (var path in paths) _content.Append(path).Append('\n');
    }

    private void Fill(Color color)
    {
        Opacity(color.A);
        _content.Append(Rgb(color)).Append(" rg ");
    }

    private void Opacity(byte alpha)
    {
        // Her çizim kendi saydamlığını açıkça seçer; belgede hiç saydamlık yoksa komut yazılmaz.
        if (alpha == 255 && _opacities.Count == 0) return;
        _opacities.TryAdd(alpha, $"/G{alpha} << /ca {Number(alpha / 255.0)} /CA {Number(alpha / 255.0)} >> ");
        _content.Append($"/G{alpha} gs ");
    }

    private void FillBox(double left, double top, double width, double height) =>
        _content.Append(Box((float)left, (float)top, (float)width, (float)height)).Append(" f\n");

    private string Point(float x, float y)
    {
        var point = Vector2.Transform(new Vector2(x, y), Full);
        return $"{Number(point.X)} {Number(point.Y)}";
    }

    private string Box(float left, float top, float width, float height) => Polygon(
        [new(left, top), new(left + width, top), new(left + width, top + height), new(left, top + height)]) + " h";

    private string Polygon(PointF[] points) =>
        string.Join(' ', points.Select((point, index) => $"{Point(point.X, point.Y)} {(index == 0 ? "m" : "l")}"));

    private string Build(Action<GraphicsPath> add)
    {
        using var path = new GraphicsPath();
        add(path);
        return PathOf(path);
    }

    private string PathOf(GraphicsPath path)
    {
        if (path.PointCount == 0) return "";
        var output = new StringBuilder();
        var points = path.PathPoints;
        var types = path.PathTypes;
        for (var i = 0; i < points.Length; i++)
        {
            string At(int index) => Point(points[index].X, points[index].Y);
            switch (types[i] & 7)
            {
                case 0: output.Append($"{At(i)} m "); break;
                case 3 when i + 2 < points.Length: output.Append($"{At(i)} {At(i + 1)} {At(i + 2)} c "); i += 2; break;
                default: output.Append($"{At(i)} l "); break;
            }

            if ((types[i] & 0x80) != 0) output.Append("h ");
        }

        return output.ToString().TrimEnd();
    }

    private static Color BrushColor(Brush brush) => brush switch
    {
        LinearGradientBrush gradient => gradient.LinearColors[0],
        HatchBrush hatch => hatch.ForegroundColor,
        _ => Color.Black
    };

    private static RectangleF Bounds(PointF[] points)
    {
        float left = points.Min(point => point.X), top = points.Min(point => point.Y);
        return new RectangleF(left, top, points.Max(point => point.X) - left, points.Max(point => point.Y) - top);
    }

    private static PointF[] Convert(Point[] points) => [.. points.Select(point => new PointF(point.X, point.Y))];

    private static Matrix3x2 Convert(Matrix matrix)
    {
        var values = matrix.Elements;
        return new Matrix3x2(values[0], values[1], values[2], values[3], values[4], values[5]);
    }

    private static string Rgb(Color color) => $"{Number(color.R / 255.0)} {Number(color.G / 255.0)} {Number(color.B / 255.0)}";

    private static string Format(Matrix3x2 matrix) => string.Join(' ',
        new[] { matrix.M11, matrix.M12, matrix.M21, matrix.M22, matrix.M31, matrix.M32 }.Select(value => value.ToString("0.#####", System.Globalization.CultureInfo.InvariantCulture)));
}

/// <summary>Belgedeki resimler; aynı resim bir kez yazılır.</summary>
internal sealed class PdfImages(PdfFile file)
{
    private readonly Dictionary<string, (string Name, int Id)> _written = [];

    public (string Name, int Id) Add(Image image)
    {
        using var copy = new Bitmap(image.Width, image.Height, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(copy))
        {
            graphics.DrawImage(image, new Rectangle(0, 0, copy.Width, copy.Height), 0, 0, image.Width, image.Height, GraphicsUnit.Pixel);
        }

        var pixels = Pixels(copy);
        var key = $"{copy.Width}x{copy.Height}-{System.Convert.ToHexString(SHA256.HashData(pixels))}";
        if (_written.TryGetValue(key, out var known)) return known;

        var colors = new byte[pixels.Length / 4 * 3];
        var alpha = new byte[pixels.Length / 4];
        for (int from = 0, pixel = 0; from < pixels.Length; from += 4, pixel++)
        {
            colors[pixel * 3] = pixels[from + 2];
            colors[pixel * 3 + 1] = pixels[from + 1];
            colors[pixel * 3 + 2] = pixels[from];
            alpha[pixel] = pixels[from + 3];
        }

        var size = $"/Type /XObject /Subtype /Image /Width {copy.Width} /Height {copy.Height} /BitsPerComponent 8";
        var isOpaque = alpha.All(value => value == 255);
        int id;
        if (isOpaque && image.RawFormat.Guid == ImageFormat.Jpeg.Guid)
        {
            // Fotoğraf sıkıştırılmadan yazılırsa dosya çok büyür.
            using var buffer = new MemoryStream();
            using var options = new EncoderParameters(1);
            options.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 92L);
            using var opaque = copy.Clone(new Rectangle(0, 0, copy.Width, copy.Height), PixelFormat.Format24bppRgb);
            opaque.Save(buffer, ImageCodecInfo.GetImageEncoders().First(codec => codec.FormatID == ImageFormat.Jpeg.Guid), options);
            id = file.AddStream($"{size} /ColorSpace /DeviceRGB /Filter /DCTDecode", buffer.ToArray(), compress: false);
        }
        else
        {
            var mask = isOpaque ? "" : $" /SMask {file.AddStream($"{size} /ColorSpace /DeviceGray", alpha)} 0 R";
            id = file.AddStream($"{size} /ColorSpace /DeviceRGB{mask}", colors);
        }

        return _written[key] = ($"I{_written.Count + 1}", id);
    }

    private static byte[] Pixels(Bitmap bitmap)
    {
        var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            var pixels = new byte[bitmap.Width * bitmap.Height * 4];
            for (var row = 0; row < bitmap.Height; row++)
            {
                System.Runtime.InteropServices.Marshal.Copy(data.Scan0 + row * data.Stride, pixels, row * bitmap.Width * 4, bitmap.Width * 4);
            }

            return pixels;
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }
}
