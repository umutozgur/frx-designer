using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Text.Json;
using FastReport;
using FastReport.Utils;

namespace FrxDesigner;

public enum ChartType { Column, Bar, Line, Pie }

public enum ChartAggregate { Sum, Count, Avg }

/// <summary>
/// Bir veri kaynağını kategoriye göre toplayıp çizen grafik. FastReport Open Source'ta grafik nesnesi olmadığı için
/// bu kitaplığa özeldir; şablon FastReport'un kendi tasarımcısında açılırsa tanınmaz.
/// </summary>
public sealed class ChartObject : ReportComponentBase
{
    // Renk körlüğünde de ayırt edilen sabit sıra; dokuzuncu dilim renk almaz, "Diğer"de toplanır.
    private static readonly Color[] Palette =
    [
        Color.FromArgb(0x25, 0x7D, 0xE0), Color.FromArgb(0xF4, 0x72, 0x30), Color.FromArgb(0x00, 0xB8, 0x94), Color.FromArgb(0xF2, 0xA6, 0x00),
        Color.FromArgb(0xEE, 0x7F, 0xAC), Color.FromArgb(0x00, 0x8A, 0x17), Color.FromArgb(0x6A, 0x4C, 0xE2), Color.FromArgb(0xEC, 0x46, 0x47)
    ];

    private static readonly Color Ink = Color.FromArgb(0x19, 0x19, 0x19);
    private static readonly Color Muted = Color.FromArgb(0x55, 0x55, 0x55);
    private static readonly Color Rest = Color.FromArgb(0xB4, 0xB4, 0xB4);
    private static readonly Color GridLine = Color.FromArgb(0xE3, 0xE3, 0xE3);

    private sealed record Item(string Label, double Value);

    public ChartType ChartType { get; set; }
    public string DataSource { get; set; } = "";
    public string Category { get; set; } = "";
    public string Value { get; set; } = "";
    public ChartAggregate Aggregate { get; set; }
    public string Title { get; set; } = "";
    public bool SortByValue { get; set; }
    public bool ShowValues { get; set; } = true;
    public Font Font { get; set; } = new("Arial", 9);

    /// <summary>Hesaplanmış noktalar; hazırlanmış sayfada saklanır, şablonda bulunamaz.</summary>
    public string Points { get; set; } = "";

    public override void Assign(Base source)
    {
        base.Assign(source);
        if (source is not ChartObject chart) return;
        (ChartType, DataSource, Category, Value, Aggregate) = (chart.ChartType, chart.DataSource, chart.Category, chart.Value, chart.Aggregate);
        (Title, SortByValue, ShowValues, Font, Points) = (chart.Title, chart.SortByValue, chart.ShowValues, chart.Font, chart.Points);
    }

    public override void Serialize(FRWriter writer)
    {
        base.Serialize(writer);
        writer.WriteValue("ChartType", ChartType);
        writer.WriteStr("DataSource", DataSource);
        writer.WriteStr("Category", Category);
        writer.WriteStr("Value", Value);
        writer.WriteValue("Aggregate", Aggregate);
        writer.WriteStr("Title", Title);
        writer.WriteBool("SortByValue", SortByValue);
        writer.WriteBool("ShowValues", ShowValues);
        writer.WriteValue("Font", Font);
        writer.WriteStr("Points", Points);
    }

    public override string[] GetExpressions() =>
        [.. base.GetExpressions() ?? [], .. new[] { Category, Value }.Where(expression => expression.Length > 0)];

    /// <summary>Rapor basılmadan önce bir kez hesaplanır; böylece bantların veri üzerindeki ilerleyişine karışmaz.</summary>
    public override void InitializeComponent()
    {
        base.InitializeComponent();
        var source = Report.GetDataSource(DataSource);
        if (source is null || Category.Length == 0 || (Value.Length == 0 && Aggregate != ChartAggregate.Count))
        {
            throw new ReportTemplateException($"'{Name}' grafiğinin veri kaynağı, kategorisi ve değeri seçilmelidir.");
        }

        var groups = new Dictionary<string, (double Sum, int Count)>();
        var order = new List<string>();
        source.Init();
        for (source.First(); source.HasMoreRows; source.Next())
        {
            var label = ReportFunctions.Text(Report.Calc(Category));
            var value = Aggregate == ChartAggregate.Count ? 1 : (double)(ReportFunctions.Number(Report.Calc(Value)) ?? 0);
            if (!groups.TryGetValue(label, out var group)) order.Add(label);
            groups[label] = (group.Sum + value, group.Count + 1);
        }

        var items = order.Select(label => new Item(label, Aggregate == ChartAggregate.Avg ? groups[label].Sum / groups[label].Count : groups[label].Sum));
        if (SortByValue) items = items.OrderByDescending(item => item.Value);
        Points = JsonSerializer.Serialize(items);
    }

    public override void Draw(FRPaintEventArgs e)
    {
        base.Draw(e);
        var graphics = e.Graphics;
        var state = graphics.Save();
        try
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.TranslateTransform(AbsLeft * e.ScaleX, AbsTop * e.ScaleY);
            graphics.ScaleTransform(e.ScaleX, e.ScaleY);
            using var painter = new Painter(graphics, Font);
            var area = new RectangleF(4, 4, Width - 8, Height - 8);
            if (Title.Length > 0)
            {
                painter.Text(Title, new RectangleF(area.X, area.Y, area.Width, painter.LineHeight * 1.3f), StringAlignment.Near, bold: true);
                area = new RectangleF(area.X, area.Y + painter.LineHeight * 1.7f, area.Width, area.Height - painter.LineHeight * 1.7f);
            }

            var items = Points.Length == 0 ? [] : JsonSerializer.Deserialize<Item[]>(Points)!;
            if (area.Width < 40 || area.Height < 30) return;
            if (items.Length == 0) painter.Text("Veri yok", area, StringAlignment.Center);
            else if (ChartType == ChartType.Pie) DrawPie(painter, area, items);
            else if (ChartType == ChartType.Bar) DrawBars(painter, area, items);
            else DrawColumns(painter, area, items);
        }
        finally
        {
            graphics.Restore(state);
        }

        Border.Draw(e, new RectangleF(AbsLeft, AbsTop, Width, Height));
    }

    /// <summary>Sütun ve çizgi grafiği.</summary>
    private void DrawColumns(Painter painter, RectangleF area, Item[] items)
    {
        var line = painter.LineHeight;
        var scale = new Scale(items, Math.Max(2, (int)(area.Height / (line * 2.5f))));
        var axis = scale.Ticks.Max(tick => painter.Width(scale.Format(tick))) + 6;
        var plot = RectangleF.FromLTRB(area.X + axis, area.Y + line, area.Right, area.Bottom - line * 1.4f);
        float Y(double value) => plot.Bottom - (float)scale.Position(value) * plot.Height;
        foreach (var tick in scale.Ticks)
        {
            painter.Line(tick == 0 ? Muted : GridLine, plot.Left, Y(tick), plot.Right, Y(tick));
            painter.Text(scale.Format(tick), new RectangleF(area.X, Y(tick) - line / 2, axis - 4, line), StringAlignment.Far);
        }

        var slot = plot.Width / items.Length;
        float X(int index) => plot.Left + slot * (index + 0.5f);
        // Adlar sığmıyorsa üç noktayla kısaltılır; o da okunmuyorsa aralıklı yazılır.
        var widest = items.Max(item => painter.Width(item.Label)) + 4;
        var step = widest <= slot ? 1 : Math.Max(1, (int)Math.Ceiling(Math.Min(widest, 90) / slot));
        for (var i = 0; i < items.Length; i += step)
        {
            // Kenardaki ad grafiğin dışına taşmaz.
            var half = Math.Min(slot * step / 2, Math.Min(X(i) - area.X, area.Right - X(i)) + 2);
            painter.Text(items[i].Label, new RectangleF(X(i) - half, plot.Bottom + line * 0.3f, half * 2, line), StringAlignment.Center);
        }

        var valuesFit = ShowValues && items.Max(item => painter.Width(scale.Format(item.Value))) + 2 <= slot;
        if (ChartType == ChartType.Line)
        {
            var points = items.Select((item, index) => new PointF(X(index), Y(item.Value))).ToArray();
            painter.Lines(Palette[0], points);
            if (slot >= 14 || points.Length == 1) foreach (var point in points) painter.Dot(Palette[0], point);
        }
        else
        {
            var thickness = Math.Min(24, Math.Max(slot * 0.65f, Math.Min(slot, 1)));
            for (var i = 0; i < items.Length; i++)
            {
                painter.Bar(Palette[0], X(i) - thickness / 2, Y(0), thickness, Y(items[i].Value) - Y(0), vertical: true);
            }
        }

        if (!valuesFit) return;
        for (var i = 0; i < items.Length; i++)
        {
            // Çizgide değer, çizginin geçmediği tarafa yazılır.
            var neighbours = items[Math.Max(0, i - 1)].Value + items[Math.Min(items.Length - 1, i + 1)].Value;
            var above = ChartType == ChartType.Line ? items[i].Value * 2 >= neighbours : items[i].Value >= 0;
            var top = above ? Y(items[i].Value) - line - 4 : Y(items[i].Value) + 4;
            painter.Text(scale.Format(items[i].Value), new RectangleF(X(i) - slot / 2, top, slot, line), StringAlignment.Center, ink: true);
        }
    }

    private void DrawBars(Painter painter, RectangleF area, Item[] items)
    {
        var line = painter.LineHeight;
        var scale = new Scale(items, Math.Max(2, (int)(area.Width / 90)));
        var labels = Math.Min(items.Max(item => painter.Width(item.Label)) + 8, area.Width * 0.35f);
        var end = ShowValues ? items.Max(item => painter.Width(scale.Format(item.Value))) + 8 : painter.Width(scale.Format(scale.Ticks[^1])) / 2;
        var plot = RectangleF.FromLTRB(area.X + labels, area.Y, area.Right - end, area.Bottom - line * 1.3f);
        float X(double value) => plot.Left + (float)scale.Position(value) * plot.Width;
        foreach (var tick in scale.Ticks)
        {
            painter.Line(tick == 0 ? Muted : GridLine, X(tick), plot.Top, X(tick), plot.Bottom);
            painter.Text(scale.Format(tick), new RectangleF(X(tick) - 45, plot.Bottom + line * 0.2f, 90, line), StringAlignment.Center);
        }

        var slot = plot.Height / items.Length;
        var thickness = Math.Min(24, Math.Max(slot * 0.65f, Math.Min(slot, 1)));
        var step = Math.Max(1, (int)Math.Ceiling(line / slot));
        for (var i = 0; i < items.Length; i++)
        {
            var middle = plot.Top + slot * (i + 0.5f);
            painter.Bar(Palette[0], X(0), middle - thickness / 2, X(items[i].Value) - X(0), thickness, vertical: false);
            if (i % step != 0) continue;
            painter.Text(items[i].Label, new RectangleF(area.X, middle - line / 2, labels - 4, line), StringAlignment.Far);
            if (ShowValues) painter.Text(scale.Format(items[i].Value), new RectangleF(X(Math.Max(0, items[i].Value)) + 2, middle - line / 2, end, line), StringAlignment.Near, ink: true);
        }
    }

    private void DrawPie(Painter painter, RectangleF area, Item[] items)
    {
        // Eksi değerin pastada karşılığı yoktur.
        var slices = items.Where(item => item.Value > 0).OrderByDescending(item => item.Value).ToList();
        if (slices.Count == 0)
        {
            painter.Text("Veri yok", area, StringAlignment.Center);
            return;
        }

        if (slices.Count > Palette.Length)
        {
            var rest = slices[(Palette.Length - 1)..];
            slices = [.. slices[..(Palette.Length - 1)], new Item($"Diğer ({rest.Count})", rest.Sum(item => item.Value))];
        }

        Color ColorOf(int index) => slices[index].Label.StartsWith("Diğer (", StringComparison.Ordinal) ? Rest : Palette[index];
        var total = slices.Sum(item => item.Value);
        var line = painter.LineHeight * 1.35f;
        var scale = new Scale(items, 4);
        var texts = slices.Select(item => $"{item.Value / total:P1}" + (ShowValues ? $"  ({scale.Format(item.Value)})" : "")).ToList();
        var valueWidth = texts.Max(painter.Width) + 4;
        var names = slices.Max(item => painter.Width(item.Label)) + 6;
        // Adlar okunabilsin diye önce pasta küçülür, yetmezse adlar kısaltılır.
        var size = Math.Max(Math.Min(area.Height, area.Width - names - valueWidth - 28), Math.Min(area.Height, area.Width * 0.3f));
        var circle = new RectangleF(area.X, area.Y + (area.Height - size) / 2, size, size);
        var start = -90f;
        for (var i = 0; i < slices.Count; i++)
        {
            var sweep = (float)(slices[i].Value / total * 360);
            painter.Slice(ColorOf(i), circle, start, sweep, separated: slices.Count > 1);
            start += sweep;
        }

        var left = circle.Right + 14;
        var nameWidth = Math.Min(names, Math.Max(20, area.Right - left - 14 - valueWidth));
        var top = area.Y + Math.Max(0, (area.Height - line * slices.Count) / 2);
        for (var i = 0; i < slices.Count && top + line <= area.Bottom + 1; i++, top += line)
        {
            painter.Swatch(ColorOf(i), left, top + line / 2 - 4.5f);
            painter.Text(slices[i].Label, new RectangleF(left + 14, top, nameWidth, line), StringAlignment.Near, ink: true);
            painter.Text(texts[i], new RectangleF(left + 14 + nameWidth, top, valueWidth, line), StringAlignment.Near);
        }
    }

    /// <summary>Değer ekseni: sıfırı içerir, yuvarlak aralıklarla bölünür.</summary>
    private sealed class Scale
    {
        private readonly bool _whole;
        private readonly double _low;
        private readonly double _high;
        private readonly int _digits;

        public Scale(Item[] items, int count)
        {
            var low = Math.Min(0, items.Min(item => item.Value));
            var high = Math.Max(0, items.Max(item => item.Value));
            if (high - low <= 0) high = 1;
            _whole = items.All(item => item.Value == Math.Truncate(item.Value));
            var rough = (high - low) / count;
            var power = Math.Pow(10, Math.Floor(Math.Log10(rough)));
            var step = new[] { 1, 2, 5, 10 }.First(factor => factor * power >= rough * 0.999) * power;
            if (_whole) step = Math.Max(1, step);
            _digits = Math.Clamp((int)-Math.Floor(Math.Log10(step)), 0, 10);
            var first = (int)Math.Floor(low / step + 1e-9);
            var last = (int)Math.Ceiling(high / step - 1e-9);
            Ticks = [.. Enumerable.Range(first, last - first + 1).Select(index => index * step)];
            (_low, _high) = (Ticks[0], Ticks[^1]);
        }

        public double[] Ticks { get; }

        public double Position(double value) => (value - _low) / (_high - _low);

        public string Format(double value) => Ticks.Contains(value)
            ? value.ToString($"N{_digits}", CultureInfo.CurrentCulture)
            : value.ToString(_whole ? "N0" : "N2", CultureInfo.CurrentCulture);
    }

    /// <summary>Grafiğin parçalarını çizer; bütün boyutlar rapor pikselidir.</summary>
    private sealed class Painter : IDisposable
    {
        private readonly IGraphics _graphics;
        private readonly Font _font;
        private readonly Font _bold;
        private readonly StringFormat _format = new() { FormatFlags = StringFormatFlags.NoWrap, LineAlignment = StringAlignment.Center };

        public Painter(IGraphics graphics, Font font)
        {
            _graphics = graphics;
            var size = font.Size * 96 / graphics.DpiY;
            _font = new Font(font.FontFamily, size, FontStyle.Regular);
            _bold = new Font(font.FontFamily, size * 1.15f, FontStyle.Bold);
            LineHeight = graphics.MeasureString("Ağ", _font).Height;
        }

        public float LineHeight { get; }

        public float Width(string text) => _graphics.MeasureString(text, _font).Width;

        public void Text(string text, RectangleF area, StringAlignment alignment, bool ink = false, bool bold = false)
        {
            var font = bold ? _bold : _font;
            if (_graphics.MeasureString(text, font).Width > area.Width + 1)
            {
                var length = text.Length;
                while (length > 0 && _graphics.MeasureString(text[..length].TrimEnd() + "…", font).Width > area.Width) length--;
                if (length == 0) return;
                text = text[..length].TrimEnd() + "…";
            }

            using var brush = new SolidBrush(ink || bold ? Ink : Muted);
            _format.Alignment = alignment;
            _format.FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.NoClip;
            _graphics.DrawString(text, font, brush, area, _format);
        }

        public void Line(Color color, float x1, float y1, float x2, float y2)
        {
            using var pen = new Pen(color, 0.75f);
            _graphics.DrawLine(pen, x1, y1, x2, y2);
        }

        public void Lines(Color color, PointF[] points)
        {
            if (points.Length < 2) return;
            using var pen = new Pen(color, 2) { LineJoin = LineJoin.Round, StartCap = LineCap.Round, EndCap = LineCap.Round };
            _graphics.DrawLines(pen, points);
        }

        public void Dot(Color color, PointF center)
        {
            Fill(Color.White, path => path.AddEllipse(center.X - 5, center.Y - 5, 10, 10));
            Fill(color, path => path.AddEllipse(center.X - 4, center.Y - 4, 8, 8));
        }

        public void Swatch(Color color, float left, float top) => Fill(color, path => path.AddRectangle(new RectangleF(left, top, 9, 9)));

        /// <summary>Taban çizgisinden başlayan çubuk; yalnızca değer ucu yuvarlaktır. Boy eksi olabilir.</summary>
        public void Bar(Color color, float x, float y, float width, float height, bool vertical)
        {
            var area = new RectangleF(Math.Min(x, x + width), Math.Min(y, y + height), Math.Abs(width), Math.Abs(height));
            var length = vertical ? area.Height : area.Width;
            var thickness = vertical ? area.Width : area.Height;
            if (length < 0.1f) return;
            var radius = Math.Min(4, Math.Min(thickness / 2, length));
            if (radius < 1)
            {
                Fill(color, path => path.AddRectangle(area));
                return;
            }

            // Sağ üst köşeden başlayıp saat yönünde; yuvarlatılmayan köşe düz geçilir.
            var (d, up, right) = (radius * 2, height < 0, width > 0);
            bool Rounded(bool isRight, bool isBottom) => vertical ? isBottom != up : isRight == right;
            Fill(color, path =>
            {
                Corner(path, Rounded(true, false), area.Right, area.Top, new RectangleF(area.Right - d, area.Top, d, d), 270);
                Corner(path, Rounded(true, true), area.Right, area.Bottom, new RectangleF(area.Right - d, area.Bottom - d, d, d), 0);
                Corner(path, Rounded(false, true), area.Left, area.Bottom, new RectangleF(area.Left, area.Bottom - d, d, d), 90);
                Corner(path, Rounded(false, false), area.Left, area.Top, new RectangleF(area.Left, area.Top, d, d), 180);
                path.CloseFigure();
            });
        }

        public void Slice(Color color, RectangleF circle, float start, float sweep, bool separated)
        {
            if (!separated)
            {
                Fill(color, path => path.AddEllipse(circle));
                return;
            }

            Fill(color, path => path.AddPie(circle.X, circle.Y, circle.Width, circle.Height, start, sweep));
            using var gap = new Pen(Color.White, 1.5f) { LineJoin = LineJoin.Round };
            _graphics.DrawPie(gap, circle.X, circle.Y, circle.Width, circle.Height, start, sweep);
        }

        public void Dispose()
        {
            _font.Dispose();
            _bold.Dispose();
            _format.Dispose();
        }

        private static void Corner(GraphicsPath path, bool rounded, float x, float y, RectangleF circle, float start)
        {
            if (rounded) path.AddArc(circle, start, 90);
            else path.AddLine(x, y, x, y);
        }

        private void Fill(Color color, Action<GraphicsPath> build)
        {
            using var brush = new SolidBrush(color);
            using var path = new GraphicsPath(FillMode.Winding);
            build(path);
            _graphics.FillPath(brush, path);
        }
    }
}
