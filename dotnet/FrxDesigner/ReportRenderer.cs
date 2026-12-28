using System.Data;
using FastReport;
using FastReport.Utils;
using FrxPdf;

namespace FrxDesigner;

public static class ReportRenderer
{
    // FastReport fontconfig eşleştirmesini kullanmaz. Asıl yazı tipi yoksa (Linux) aynı ölçülerdeki
    // ücretsiz karşılığı seçilir; böylece yerleşim tasarımcıdakiyle aynı kalır.
    static ReportRenderer()
    {
        FontManager.AddSubstituteFont("Arial", "Liberation Sans");
        FontManager.AddSubstituteFont("Times New Roman", "Liberation Serif");
        FontManager.AddSubstituteFont("Courier New", "Liberation Mono");
        // Kayıt, şablondaki öğenin tanınmasını ve derlenen ifadelerin ReportFunctions'a erişmesini sağlar.
        RegisteredObjects.Add(typeof(ChartObject), "ReportPage", 0);
    }

    /// <summary>
    /// Şablonu denetler, veriyle doldurur ve PDF üretir. Kaydedilmiş şablonlar da her seferinde
    /// yeniden denetlenir; çağıranın önceden denetlemesi gerekmez.
    /// </summary>
    /// <param name="data"><see cref="ReportSchema.CreateDataSet"/> ile oluşturulup doldurulan veri.</param>
    /// <exception cref="ReportTemplateException">Şablon geçersiz veya çalıştırılamıyor.</exception>
    public static byte[] RenderPdf(string template, ReportSchema schema, DataSet data)
    {
        var safeTemplate = TemplateSanitizer.Compile(template, schema);
        using var report = new Report();
        try
        {
            report.LoadFromString(safeTemplate);
            report.RegisterData(data, schema.Name);
            if (!report.Prepare())
            {
                throw new ReportTemplateException("Rapor hazırlanamadı.");
            }
        }
        catch (Exception exception) when (exception is not ReportTemplateException)
        {
            throw new ReportTemplateException($"Rapor hazırlanamadı: {exception.Message}", exception);
        }

        using var stream = new MemoryStream();
        using var export = new PdfExport();
        report.Export(export, stream);
        return stream.ToArray();
    }
}
