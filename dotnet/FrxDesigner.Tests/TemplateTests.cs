using System.Text;
using FastReport;
using FastReport.Barcode;
using Xunit;

namespace FrxDesigner.Tests;

public class TemplateTests
{
    private static readonly ReportSchema Schema = new("App",
        new ReportDataSource("Orders", "Siparişler",
        [
            new("Customer", "Müşteri"), new("Total", "Tutar", ReportFieldType.Decimal),
            new("Date", "Tarih", ReportFieldType.DateTime)
        ]),
        new ReportDataSource("Company", "Firma", [new("Name", "Ad"), new("Logo", "Logo", ReportFieldType.Image)]));

    private const string Pixel =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    private const string Script =
        "<ScriptText>namespace FastReport { public class ReportScript { public ReportScript() { throw new System.Exception(\"RAN\"); } } }</ScriptText>";

    private static string Template(string body = "", string reportAttributes = "", string textAttributes = "Text=\"a\"") => $"""
        <?xml version="1.0" encoding="utf-8"?>
        <Report ScriptLanguage="CSharp" {reportAttributes}>{body}<ReportPage Name="Page1"><ReportTitleBand Name="R1" Width="718" Height="30"><TextObject Name="T1" Width="100" Height="20" {textAttributes}/></ReportTitleBand></ReportPage></Report>
        """;

    private static string Barcode(string attributes) => Template().Replace("<TextObject Name=\"T1\"",
        $"<BarcodeObject Name=\"B1\" Width=\"95\" Height=\"95\" AutoSize=\"false\" {attributes}/><TextObject Name=\"T1\"");

    private static string Chart(string attributes) => Template().Replace("<TextObject Name=\"T1\"",
        $"<ChartObject Name=\"C1\" Width=\"300\" Height=\"200\" {attributes}/><TextObject Name=\"T1\"");

    public static TheoryData<string> Unsafe => new()
    {
        Template(Script),
        Template(reportAttributes: "StartReportEvent=\"_Start\""),
        Template(reportAttributes: "ReferencedAssemblies=\"evil.dll\""),
        Template(reportAttributes: "BaseReport=\"/etc/passwd\""),
        Template(textAttributes: "Text=\"[1+Evil()]\""),
        Template(textAttributes: "Text=\"[System.Environment.MachineName]\""),
        Template(textAttributes: "Text=\"[Orders.Date.GetType()]\""),
        Template(textAttributes: "Text=\"[Orders.GetType]\""),
        Template(textAttributes: "Text=\"[Orders.Name]\""),
        Template(textAttributes: "Text=\"[[Orders.Date].Ticks]\""),
        Template(textAttributes: "Text=\"[&quot;a&quot;.GetType()]\""),
        Template(textAttributes: "Text=\"[1; System.Environment.Exit(1)]\""),
        Template(textAttributes: "Text=\"[typeof(string)]\""),
        Template(textAttributes: "Text=\"[&quot;a]\""),
        Template(textAttributes: $"Text=\"[{new string('(', 5000)}1]\""),
        Template(textAttributes: $"Text=\"[{new string('(', 900)}1{new string(')', 900)}]\""),
        Template(textAttributes: "Text=\"&#91;1+Evil()&#93;\""),
        Template(textAttributes: "Text=\"&amp;#91;1+1&amp;#93;\""),
        Template(textAttributes: "Text=\"{1+1}\" Brackets=\"{,}\""),
        Template(textAttributes: "Text=\"a\" BeforePrintEvent=\"X\""),
        Template(textAttributes: "Text=\"a\" VisibleExpression=\"Evil()\""),
        Template(textAttributes: "Text=\"a\" VisibleExpression=\"[Orders.Total]\""),
        Template().Replace("Text=\"a\"/>", "Text=\"a\"><Highlight><Condition Expression=\"Value &lt; 0\"/></Highlight></TextObject>"),
        Template(textAttributes: "Text=\"a\" Hyperlink.Expression=\"1+1\""),
        Template(textAttributes: "Text=\"a\" Fill=\"Texture\""),
        Template().Replace("Name=\"T1\"", "Name=\"T1; static int x = Evil()\""),
        Template("<Dictionary><MsSqlDataConnection Name=\"C\" ConnectionString=\"Server=x\"/></Dictionary>"),
        Template("<Dictionary><TableDataSource Name=\"Orders\" SelectCommand=\"select 1\"/></Dictionary>"),
        Template("<Dictionary><TableDataSource Name=\"Orders\"><Column Name=\"Date\" DataType=\"System.String\" Expression=\"Evil()\"/></TableDataSource></Dictionary>"),
        Template("<Dictionary><TableDataSource Name=\"Other\"/></Dictionary>"),
        Template("<Dictionary><Parameter Name=\"P\" Expression=\"1+1\"/></Dictionary>"),
        Template("<Dictionary><Total Name=\"Sum\" Expression=\"System.Environment.Exit(1)\"/></Dictionary>"),
        Template().Replace("<TextObject Name=\"T1\"", "<PictureObject Name=\"T2\" ImageLocation=\"http://169.254.169.254/\"/><TextObject Name=\"T1\""),
        Barcode("Text=\"[Evil()]\" AllowExpressions=\"true\" Barcode=\"QR Code\""),
        Barcode("Text=\"{1+1}\" AllowExpressions=\"true\" Brackets=\"{,}\" Barcode=\"QR Code\""),
        Barcode("Expression=\"Evil()\" Barcode=\"QR Code\""),
        Chart("Points=\"[]\""),
        Chart("ChartType=\"Evil\""),
        Chart("DataSource=\"Other\""),
        Chart("Value=\"Evil()\""),
        Barcode("Text=\"a\" Barcode=\"System.Object\""),
        "<!DOCTYPE Report [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><Report>&x;</Report>",
        "<inherited BaseReport=\"x.frx\"/>",
        "<Report"
    };

    [Theory]
    [MemberData(nameof(Unsafe))]
    public void Unsafe_template_is_rejected(string template) =>
        Assert.Throws<ReportTemplateException>(() => TemplateSanitizer.Sanitize(template, Schema));

    [Fact]
    public void Comments_are_dropped_and_cdata_is_rejected()
    {
        Assert.DoesNotContain("ScriptText", TemplateSanitizer.Sanitize(Template($"<!-- {Script} -->"), Schema));
        Assert.Throws<ReportTemplateException>(() => TemplateSanitizer.Sanitize(Template($"<![CDATA[{Script}]]>"), Schema));
    }

    [Fact]
    public void Data_sources_are_rewritten_from_schema()
    {
        const string stale = "<Dictionary><TableDataSource Name=\"Orders\"><Column Name=\"Removed\" DataType=\"System.String\"/></TableDataSource></Dictionary>";
        foreach (var output in new[] { TemplateSanitizer.Sanitize(Template(stale), Schema), TemplateSanitizer.Sanitize(Template(), Schema) })
        {
            Assert.DoesNotContain("Removed", output);
            Assert.Contains("ReferenceName=\"App.Company\"", output);
            Assert.Contains("<Column Name=\"Total\" DataType=\"System.Decimal\"/>", output);
            Assert.Equal(output, TemplateSanitizer.Sanitize(output, Schema));
        }
    }

    [Fact]
    public void Schema_rejects_names_that_could_become_code() =>
        Assert.Throws<ArgumentException>(() => new ReportSchema("App", new ReportDataSource("A.B", "x", [])));

    [Fact]
    public void Group_total_and_picture_template_renders()
    {
        var template = $"""
            <Report ScriptLanguage="CSharp"><Dictionary><Total Name="Sum1" Expression="[Orders.Total]" Evaluator="Data1" PrintOn="Footer1"/></Dictionary>
            <ReportPage Name="Page1">
              <ReportTitleBand Name="Title1" Width="718.2" Height="40"><PictureObject Name="P1" Width="40" Height="40" Image="{Pixel}"/><TextObject Name="T0" Left="50" Width="300" Height="20" Text="[Company.Name]"/></ReportTitleBand>
              <GroupHeaderBand Name="Group1" Width="718.2" Height="20" Condition="[Orders.Customer]"><TextObject Name="T1" Width="300" Height="20" Text="[Orders.Customer]"/>
                <DataBand Name="Data1" Width="718.2" Height="20" DataSource="Orders"><TextObject Name="T2" Width="300" Height="20" Text="[Orders.Total]" Format="Number" Format.UseLocale="false" Format.DecimalDigits="2"/></DataBand>
                <GroupFooterBand Name="Footer1" Width="718.2" Height="20"><TextObject Name="T3" Width="300" Height="20" Text="[Sum1]"/></GroupFooterBand>
              </GroupHeaderBand></ReportPage></Report>
            """;
        var data = Schema.CreateDataSet();
        data.Tables["Company"]!.Rows.Add("Örnek [NoSuch.Thing(1)]");
        for (var i = 0; i < 200; i++) data.Tables["Orders"]!.Rows.Add($"Müşteri {i % 3}", 10.5m, DateTime.UtcNow);

        var pdf = ReportRenderer.RenderPdf(template, Schema, data);

        Assert.Equal("%PDF", Encoding.ASCII.GetString(pdf, 0, 4));
        if (Environment.GetEnvironmentVariable("FRX_PDF_OUT") is { Length: > 0 } path) File.WriteAllBytes(path, pdf);
    }

    private static string Picture(string attributes) => Template().Replace("<TextObject Name=\"T1\"",
        $"<PictureObject Name=\"P1\" Width=\"40\" Height=\"20\" {attributes}/><TextObject Name=\"T1\"");

    [Theory]
    [InlineData(true, 1)]
    [InlineData(false, 0)]
    public void Image_field_prints_its_bytes_and_stays_empty_without_a_value(bool hasLogo, int images)
    {
        var template = TemplateSanitizer.Sanitize(Picture("DataColumn=\"Company.Logo\""), Schema);
        Assert.Equal(template, TemplateSanitizer.Sanitize(template, Schema));
        var data = Schema.CreateDataSet();
        data.Tables["Company"]!.Rows.Add("Örnek", hasLogo ? Convert.FromBase64String(Pixel) : null);

        using var pdf = UglyToad.PdfPig.PdfDocument.Open(ReportRenderer.RenderPdf(template, Schema, data));

        Assert.Equal(images, pdf.GetPage(1).GetImages().Count());
    }

    [Theory]
    [InlineData("DataColumn=\"Company.Name\"")]
    [InlineData("DataColumn=\"Company.Missing\"")]
    [InlineData("DataColumn=\"http://169.254.169.254/\"")]
    public void Picture_can_only_be_bound_to_an_image_field(string attributes) =>
        Assert.Throws<ReportTemplateException>(() => TemplateSanitizer.Sanitize(Picture(attributes), Schema));

    [Fact]
    public void Image_field_cannot_be_used_as_text() =>
        Assert.Throws<ReportTemplateException>(() => TemplateSanitizer.Sanitize(Template(textAttributes: "Text=\"[Company.Logo]\""), Schema));

    [Theory]
    [InlineData("QR Code")]
    [InlineData("Datamatrix")]
    [InlineData("Code128")]
    [InlineData("Code39")]
    [InlineData("EAN13")]
    [InlineData("EAN8")]
    public void Barcode_types_are_known_to_FastReport_and_render(string type)
    {
        var template = Barcode($"Text=\"[Company.Name]\" AllowExpressions=\"true\" Barcode=\"{type}\"");
        using var report = new Report();
        report.LoadFromString(TemplateSanitizer.Sanitize(template, Schema));
        Assert.Equal(type, ((BarcodeObject)report.FindObject("B1")).SymbologyName);

        var data = Schema.CreateDataSet();
        data.Tables["Company"]!.Rows.Add("1234567");
        Assert.NotEmpty(ReportRenderer.RenderPdf(template, Schema, data));
    }
}
