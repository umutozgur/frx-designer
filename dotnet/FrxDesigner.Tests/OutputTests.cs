using System.Data;
using System.Globalization;
using System.Security;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using Xunit;

namespace FrxDesigner.Tests;

/// <summary>Üretilen PDF'i bağımsız bir okuyucuyla açar; metin gerçekten seçilebilir olmalıdır.</summary>
public class OutputTests
{
    private static readonly ReportSchema Schema = new("App", new ReportDataSource("Orders", "Siparişler",
    [
        new("Customer", "Müşteri"), new("Quantity", "Adet", ReportFieldType.Int32), new("Price", "Fiyat", ReportFieldType.Decimal),
        new("Date", "Tarih", ReportFieldType.DateTime), new("Paid", "Ödendi", ReportFieldType.Boolean)
    ]));

    public OutputTests() => CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("tr-TR");

    private static DataSet Data()
    {
        var data = Schema.CreateDataSet();
        data.Tables["Orders"]!.Rows.Add("Ayşe Işık", 3, 10.5m, new DateTime(2026, 5, 4), true);
        data.Tables["Orders"]!.Rows.Add("Çağrı", 0, 2.345m, new DateTime(2026, 6, 1), false);
        return data;
    }

    private static PdfDocument Render(string objects, string dictionary = "", string bands = "") => PdfDocument.Open(ReportRenderer.RenderPdf($"""
        <Report ScriptLanguage="CSharp"><Dictionary>{dictionary}</Dictionary><ReportPage Name="Page1">
        <DataBand Name="Data1" Width="718.2" Height="20" DataSource="Orders">{objects}</DataBand>{bands}</ReportPage></Report>
        """, Schema, Data()));

    private static string Line(string expression, string attributes = "") =>
        $"<TextObject Name=\"T1\" Width=\"700\" Height=\"20\" Text=\"{SecurityElement.Escape(expression)}\" {attributes}/>";

    private static string[] Lines(PdfDocument pdf) =>
        [.. pdf.GetPages().SelectMany(page => page.Letters.GroupBy(letter => Math.Round(letter.StartBaseLine.Y)).OrderByDescending(line => line.Key))
            .Select(line => string.Concat(line.Select(letter => letter.Value)))];

    [Theory]
    [InlineData("[[Orders.Quantity] * [Orders.Price]]", "31,5", "0")]
    [InlineData("KDV: [[Orders.Price] * 0.20] TL", "KDV: 2,1 TL", "KDV: 0,469 TL")]
    [InlineData("[Round([Orders.Price], 2)]", "10,5", "2,35")]
    [InlineData("[-(1 + 2) * 3 - 10 / 4]", "-11,5", "-11,5")]
    [InlineData("[IIf([Orders.Quantity] > 2, \"çok [3+]\", \"az\")]", "çok [3+]", "az")]
    [InlineData("[IIf([Orders.Paid] && !([Orders.Quantity] == 0), \"ödendi\", [Orders.Price])]", "ödendi", "2,345")]
    [InlineData("x[[Orders.Price] / [Orders.Quantity]]", "x3,5", "x")]
    [InlineData("[UpperCase([Orders.Customer]) + \" #\" + [Row#]]", "AYŞE IŞIK #1", "ÇAĞRI #2")]
    [InlineData("[AddDays([Orders.Date], 30)] [Year([Orders.Date])]", "3.06.2026 00:00:00 2026", "1.07.2026 00:00:00 2026")]
    [InlineData("[FormatDateTime([Orders.Date] + 30, \"dd.MM.yyyy\")]", "03.06.2026", "01.07.2026")]
    [InlineData("[FormatNumber([Orders.Price] * 1000)]", "10.500,00", "2.345,00")]
    [InlineData("[Substring([Orders.Customer], 0, 3)]", "Ayş", "Çağ")]
    [InlineData("[IIf([Orders.Customer] = \"Çağrı\", \"\\\"; evil\", \"yok\")]", null, null)]
    public void Expressions_are_calculated(string expression, string? first, string? second)
    {
        if (first is null)
        {
            Assert.Throws<ReportTemplateException>(() => Render(Line(expression)));
            return;
        }

        using var pdf = Render(Line(expression));
        Assert.Equal([first, second], Lines(pdf).Select(line => line.Trim()));
    }

    [Fact]
    public void Calculated_value_uses_the_number_format()
    {
        using var pdf = Render(Line("[[Orders.Price] * 1000]", "Format=\"Number\" Format.UseLocale=\"false\" Format.DecimalDigits=\"2\" Format.DecimalSeparator=\",\" Format.GroupSeparator=\".\""));
        Assert.Equal(["10.500,00", "2.345,00"], Lines(pdf));
    }

    [Fact]
    public void Total_of_an_expression_and_expression_of_a_total()
    {
        using var pdf = Render(Line("a"),
            "<Total Name=\"Sum1\" Expression=\"[Orders.Quantity] * [Orders.Price]\" Evaluator=\"Data1\" PrintOn=\"S1\"/>",
            "<ReportSummaryBand Name=\"S1\" Width=\"718.2\" Height=\"20\"><TextObject Name=\"T2\" Width=\"300\" Height=\"20\" Text=\"[Sum1] / [[Sum1] * 2]\"/></ReportSummaryBand>");
        Assert.Contains("31,5 / 63", Lines(pdf));
    }

    [Theory]
    [InlineData("[Orders.Quantity] +", "yarım")]
    [InlineData("[Orders.Yok] + 1", "Yok")]
    [InlineData("Foo(1)", "Foo")]
    [InlineData("[Orders.Customer] * 2", "Sayı")]
    [InlineData("Round()", "Round")]
    public void Expression_errors_are_explained(string expression, string hint) =>
        Assert.Contains(hint, Assert.Throws<ReportTemplateException>(() => TemplateSanitizer.Sanitize(
            $"<Report><ReportPage Name=\"P\"><DataBand Name=\"D\">{Line($"[{expression}]")}</DataBand></ReportPage></Report>", Schema)).Message);

    [Theory]
    [InlineData("Column")]
    [InlineData("Bar")]
    [InlineData("Line")]
    [InlineData("Pie")]
    public void Chart_shows_the_data(string type)
    {
        using var pdf = Render("", bands: $"""
            <ReportSummaryBand Name="S1" Width="718.2" Height="300"><ChartObject Name="C1" Width="600" Height="280" Title="Ciro [2026]" ChartType="{type}"
              DataSource="Orders" Category="[Orders.Customer]" Value="[Orders.Quantity] * [Orders.Price] + 1"/></ReportSummaryBand>
            """);
        var text = pdf.GetPage(1).Text;
        foreach (var expected in new[] { "Ciro [2026]", "Ayşe Işık", "Çağrı", "32,50", "1,00" }) Assert.Contains(expected, text);
        Assert.Empty(pdf.GetPage(1).GetImages());
    }

    [Fact]
    public void Fonts_are_embedded_and_missing_letters_come_from_another_font()
    {
        using var pdf = Render(Line("İğneada ₺ 中", "Font=\"Arial, 10pt, style=Bold\""));
        var letters = pdf.GetPage(1).Letters;
        Assert.Contains("İğneada ₺", string.Concat(letters.Select(letter => letter.Value)));
        Assert.All(letters, letter => Assert.Contains('+', letter.FontName!));
    }

    private const string RedWhenUnpaid =
        "<Highlight><Condition Expression=\"![Orders.Paid] &amp;&amp; [Orders.Price] &lt; 5\" TextFill.Color=\"Red\" ApplyFill=\"true\" Fill.Color=\"Yellow\"/></Highlight>";

    [Fact]
    public void Text_and_table_cell_take_the_conditional_color()
    {
        using var pdf = Render(
            $"<TextObject Name=\"T1\" Width=\"100\" Height=\"20\" Text=\"[Orders.Quantity]\">{RedWhenUnpaid}</TextObject>" +
            "<TableObject Name=\"B1\" Left=\"200\" Width=\"100\" Height=\"20\"><TableColumn Name=\"C1\" Width=\"100\"/><TableRow Name=\"R1\" Height=\"20\">" +
            $"<TableCell Name=\"L1\" Text=\"[Orders.Quantity]\">{RedWhenUnpaid}</TableCell></TableRow></TableObject>");
        var colors = pdf.GetPage(1).Letters.ToLookup(letter => letter.Value, letter => letter.Color.ToRGBValues());
        Assert.Equal(2, colors["3"].Count());
        Assert.All(colors["3"], color => Assert.Equal(0, color.r));
        Assert.Equal(2, colors["0"].Count());
        Assert.All(colors["0"], color => Assert.Equal((1, 0, 0), ((int)color.r, (int)color.g, (int)color.b)));
    }

    [Fact]
    public void Object_is_hidden_by_condition()
    {
        using var pdf = Render(Line("[Orders.Customer]", "VisibleExpression=\"[Orders.Quantity] &gt; 0\""));
        Assert.Equal(["Ayşe Işık"], Lines(pdf));
    }

    [Fact]
    public void Hidden_row_leaves_no_gap()
    {
        var template = $"""
            <Report><ReportPage Name="Page1"><DataBand Name="Data1" Width="718.2" Height="20" DataSource="Orders" VisibleExpression="[Orders.Quantity] == 0">
            {Line("[Orders.Customer]")}</DataBand></ReportPage></Report>
            """;
        double Top(string source) => PdfDocument.Open(ReportRenderer.RenderPdf(source, Schema, Data())).GetPage(1).Letters.Max(letter => letter.StartBaseLine.Y);
        using var pdf = PdfDocument.Open(ReportRenderer.RenderPdf(template, Schema, Data()));
        Assert.Equal(["Çağrı"], Lines(pdf));
        Assert.Equal(Top(template.Replace("[Orders.Quantity] == 0", "true")), Top(template), 1);
    }

    [Fact]
    public void Table_cell_is_hidden_by_condition()
    {
        using var pdf = Render("<TableObject Name=\"B1\" Width=\"100\" Height=\"20\"><TableColumn Name=\"C1\" Width=\"100\"/><TableRow Name=\"R1\" Height=\"20\">" +
            "<TableCell Name=\"L1\" Text=\"[Orders.Customer]\" VisibleExpression=\"[Orders.Paid]\"/></TableRow></TableObject>");
        Assert.Equal(["Ayşe Işık"], Lines(pdf));
    }

    [Fact]
    public void First_matching_color_wins_and_hidden_rows_stay_in_totals()
    {
        using var pdf = PdfDocument.Open(ReportRenderer.RenderPdf("""
            <Report><Dictionary><Total Name="Sum1" Expression="[Orders.Quantity]" Evaluator="Data1" PrintOn="S1"/></Dictionary><ReportPage Name="Page1">
            <DataBand Name="Data1" Width="718.2" Height="20" DataSource="Orders" VisibleExpression="false"/>
            <ReportSummaryBand Name="S1" Width="718.2" Height="20"><TextObject Name="T1" Width="100" Height="20" Text="[Sum1]"><Highlight>
            <Condition Expression="[Sum1] &gt; 1" TextFill.Color="Lime"/><Condition Expression="[Sum1] &gt; 2" TextFill.Color="Red"/></Highlight></TextObject></ReportSummaryBand></ReportPage></Report>
            """, Schema, Data()));
        var letter = Assert.Single(pdf.GetPage(1).Letters);
        Assert.Equal("3", letter.Value);
        Assert.Equal(1, letter.Color.ToRGBValues().g);
    }
}
