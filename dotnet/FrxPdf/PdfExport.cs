using System.Drawing;
using System.Globalization;
using System.Numerics;
using FastReport;
using FastReport.Export;
using FastReport.Table;
using FastReport.Utils;

namespace FrxPdf;

/// <summary>
/// Hazırlanmış FastReport raporunu PDF'e yazar. Metin seçilebilir ve aranabilir kalır, çizgi ve barkodlar
/// vektördür, yazı tipleri yalnızca kullanılan harfleriyle gömülür.
/// <code>
/// report.Prepare();
/// report.Export(new PdfExport(), stream);
/// </code>
/// </summary>
public sealed class PdfExport : ExportBase
{
    private const float PointsPerPixel = 72f / 96;

    private readonly List<int> _pages = [];
    private PdfFile _file = null!;
    private PdfFonts _fonts = null!;
    private PdfImages _images = null!;
    private PdfGraphics _graphics = null!;
    private GraphicCache _cache = null!;
    private int _pageTree;
    private int _resources;
    private SizeF _size;

    /// <summary>Belge başlığı; boşsa raporun adı yazılır.</summary>
    public string Title { get; set; } = "";

    protected override string GetFileFilter() => "PDF (*.pdf)|*.pdf";

    protected override void Start()
    {
        base.Start();
        _pages.Clear();
        _file = new PdfFile(Stream);
        _fonts = new PdfFonts();
        _images = new PdfImages(_file);
        _cache = new GraphicCache();
        _pageTree = _file.Reserve();
        _resources = _file.Reserve();
    }

    protected override void ExportPageBegin(ReportPage page)
    {
        base.ExportPageBegin(page);
        _size = new SizeF(ExportUtils.GetPageWidth(page) * Units.Millimeters, ExportUtils.GetPageHeight(page) * Units.Millimeters);
        _graphics = new PdfGraphics(_file, _fonts, _images, new Matrix3x2(PointsPerPixel, 0, 0, -PointsPerPixel, 0, _size.Height * PointsPerPixel));

        var paper = new RectangleF(PointF.Empty, _size);
        if (page.Fill is SolidFill { Color: { A: > 0 } color } && color.ToArgb() != Color.White.ToArgb())
        {
            using var brush = new SolidBrush(color);
            _graphics.FillRectangle(brush, paper);
        }

        if (page.Watermark.Enabled && !page.Watermark.ShowImageOnTop) DrawWatermark(page, image: true);
        if (page.Watermark.Enabled && !page.Watermark.ShowTextOnTop) DrawWatermark(page, image: false);
        _graphics.TranslateTransform(page.LeftMargin * Units.Millimeters, page.TopMargin * Units.Millimeters);
        page.Border.Draw(Arguments(), new RectangleF(0, 0,
            _size.Width - (page.LeftMargin + page.RightMargin) * Units.Millimeters,
            _size.Height - (page.TopMargin + page.BottomMargin) * Units.Millimeters));
    }

    protected override void ExportBand(BandBase band)
    {
        base.ExportBand(band);
        Draw(band);
        foreach (Base item in band.ForEachAllConvectedObjects(this))
        {
            // Tablo kendi hücrelerini çizer.
            if (item is ReportComponentBase component and not TableCell) Draw(component);
        }
    }

    protected override void ExportPageEnd(ReportPage page)
    {
        _graphics.Transform = new System.Drawing.Drawing2D.Matrix();
        if (page.Watermark.Enabled && page.Watermark.ShowImageOnTop) DrawWatermark(page, image: true);
        if (page.Watermark.Enabled && page.Watermark.ShowTextOnTop) DrawWatermark(page, image: false);

        var (content, resources) = _graphics.Finish();
        _graphics.Dispose();
        var stream = _file.AddStream("", content);
        _pages.Add(_file.Add(
            $"<< /Type /Page /Parent {_pageTree} 0 R /MediaBox [0 0 {PdfFile.Number(_size.Width * PointsPerPixel)} {PdfFile.Number(_size.Height * PointsPerPixel)}] " +
            $"/Resources << /Font {_resources} 0 R {resources} >> /Contents {stream} 0 R >>"));
        base.ExportPageEnd(page);
    }

    protected override void Finish()
    {
        _file.Write(_resources, $"<< {_fonts.Write(_file)}>>");
        _file.Write(_pageTree, $"<< /Type /Pages /Count {_pages.Count} /Kids [{string.Join(' ', _pages.Select(id => $"{id} 0 R"))}] >>");
        var catalog = _file.Add($"<< /Type /Catalog /Pages {_pageTree} 0 R /ViewerPreferences << /DisplayDocTitle true >> >>");
        var title = Title.Length > 0 ? Title : Report.ReportInfo.Name;
        var info = _file.Add(
            $"<< /Title {PdfFile.Text(title)} /Producer (FrxPdf) /CreationDate (D:{DateTime.UtcNow.ToString("yyyyMMddHHmmss", CultureInfo.InvariantCulture)}Z) >>");
        _file.Finish(catalog, info);
        _cache.Dispose();
        base.Finish();
    }

    private void Draw(ReportComponentBase component)
    {
        if (component.Exportable) component.Draw(Arguments());
    }

    private void DrawWatermark(ReportPage page, bool image)
    {
        var paper = new RectangleF(PointF.Empty, _size);
        if (image) page.Watermark.DrawImage(Arguments(), paper, Report, false);
        else page.Watermark.DrawText(Arguments(), paper, Report, false);
    }

    private FRPaintEventArgs Arguments() => new(_graphics, 1, 1, _cache);
}
