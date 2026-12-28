using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace FrxDesigner;

/// <summary>
/// Rapor şablonlarının kod çalıştırmasını engeller.
///
/// FastReport şablonu C#'a derler: yalnızca <c>ScriptText</c> değil, köşeli parantezli her
/// ifade, olay adı ve nesne adı da üretilen koda girer; veri bağlantısı ve resim adresi ise
/// sunucudan dosya/ağ erişimi sağlar. Yasaklı metot listesi aşılabildiği için burada tersi
/// yapılır: yalnızca bilinen yerleşim öğeleri ile veri alanı ifadeleri kabul edilir.
///
/// Çıktı doğrulanan ağaçtan yeniden yazılır; böylece FastReport'un kendi XML okuyucusu
/// yorum, CDATA gibi yerlerde doğrulanandan farklı bir içerik göremez.
/// </summary>
public static partial class TemplateSanitizer
{
    private static readonly HashSet<string> SystemVariables = new(StringComparer.Ordinal)
    {
        "Date", "Page", "Page#", "PageN", "PageNofM", "TotalPages", "TotalPages#", "Row#", "AbsRow#"
    };

    private static readonly HashSet<string> Elements = new(StringComparer.Ordinal)
    {
        "Report", "Dictionary", "TableDataSource", "Column", "Total", "Styles", "Style", "ReportPage",
        "ReportTitleBand", "ReportSummaryBand", "PageHeaderBand", "PageFooterBand",
        "ColumnHeaderBand", "ColumnFooterBand", "DataHeaderBand", "DataBand", "DataFooterBand",
        "GroupHeaderBand", "GroupFooterBand", "ChildBand", "OverlayBand", "Sort",
        "TextObject", "LineObject", "ShapeObject", "PictureObject", "BarcodeObject",
        "TableObject", "TableColumn", "TableRow", "TableCell"
    };

    private static readonly HashSet<string> Attributes = new(StringComparer.Ordinal)
    {
        "Name", "ScriptLanguage", "DoublePass", "ReferenceName", "DataType", "Enabled",
        "Left", "Top", "Width", "Height", "MinWidth", "MaxWidth", "MinHeight", "MaxHeight",
        "Visible", "Printable", "Exportable", "Dock", "Anchor", "Guides", "Restrictions",
        "PaperWidth", "PaperHeight", "RawPaperSize", "Landscape", "LeftMargin", "TopMargin", "RightMargin",
        "BottomMargin", "MirrorMargins", "FirstPageSource", "OtherPagesSource", "LastPageSource", "Duplex",
        "TitleBeforeHeader", "PrintOnPreviousPage", "ResetPageNumber", "StartOnOddPage",
        "Columns.Count", "Columns.Width", "Columns.Positions",
        "CanGrow", "CanShrink", "CanBreak", "GrowToBottom", "ShiftMode", "PrintOn", "PrintOnBottom",
        "KeepTogether", "KeepDetail", "KeepChild", "KeepWithData", "StartNewPage", "FirstRowStartsNewPage",
        "RepeatOnEveryPage", "PrintIfDetailEmpty", "PrintIfDatasourceEmpty", "MaxRows", "DataSource",
        "Condition", "SortOrder", "Descending", "Expression", "TotalType", "Evaluator",
        "ResetAfterPrint", "ResetOnReprint", "IncludeInvisibleRows",
        "Text", "Font", "TextColor", "HorzAlign", "VertAlign", "Angle", "RightToLeft", "WordWrap", "Underlines",
        "AutoWidth", "AutoShrink", "AutoShrinkMinSize", "Trimming", "FontWidthRatio", "LineHeight",
        "FirstTabOffset", "TabWidth", "Clip", "Wysiwyg", "ForceJustify", "ParagraphOffset", "MergeMode",
        "AllowExpressions", "Padding", "HideZeros", "ProcessAt", "Duplicates",
        "Style", "EvenStyle", "EvenStylePriority", "ApplyBorder", "ApplyFill", "ApplyTextFill", "ApplyFont",
        "Fill", "TextFill", "Format", "Diagonal", "Shape", "Curve", "DashPattern",
        "Image", "ImageFormat", "ImageAlign", "SizeMode", "Transparency", "TransparentColor", "Grayscale", "Tile",
        "AutoSize", "ColSpan", "RowSpan", "FixedColumns", "FixedRows", "RepeatHeaders", "Layout",
        "Barcode", "ShowText", "HideIfNoData", "NoDataText",
        "Watermark", "Watermark.Enabled", "Watermark.Text", "Watermark.Font", "Watermark.TextRotation",
        "Watermark.TextFill", "Watermark.TextFill.Color", "Watermark.ShowTextOnTop"
    };

    // Bu alanlar koda parantezsiz girer; değerin tamamı tek bir veri ifadesi olmalıdır.
    private static readonly HashSet<string> ExpressionAttributes = new(StringComparer.Ordinal) { "Condition", "Expression" };

    // Bu alanlar tip adı olarak çözülür. Doku dolgusu dış resim taşıyabildiği için yoktur.
    private static readonly HashSet<string> FillTypes = new(StringComparer.Ordinal)
    {
        "Solid", "LinearGradient", "PathGradient", "Hatch", "Glass"
    };

    private static readonly HashSet<string> FormatTypes = new(StringComparer.Ordinal)
    {
        "General", "Number", "Currency", "Date", "Time", "Percent", "Boolean", "Custom"
    };

    // FastReport tanımadığı adı sessizce Code39 basar; adlar birebir onunkiler olmalıdır.
    private static readonly HashSet<string> BarcodeTypes = new(StringComparer.Ordinal)
    {
        "QR Code", "Datamatrix", "Code128", "Code39", "EAN13", "EAN8"
    };

    [GeneratedRegex(@"\[([^\[\]]*)\]")]
    private static partial Regex Token();

    [GeneratedRegex(@"^(ReportInfo\.(Name|Author|Version|Description|Created|Modified|CreatorVersion)|(Border|Fill|TextFill|Format|Barcode|StartCap|EndCap)(\.[A-Za-z]+){1,2})\z")]
    private static partial Regex AttributeGroup();

    [GeneratedRegex(@"^System\.(String|Int32|Decimal|DateTime|Boolean)\z")]
    private static partial Regex SafeDataType();

    /// <exception cref="ReportTemplateException">Şablon izin verilmeyen bir öğe içeriyor.</exception>
    public static string Sanitize(string templateContent, ReportSchema schema)
    {
        var root = Parse(templateContent);
        if (root.Name != "Report")
        {
            throw Rejected($"kök öğe '{root.Name}'");
        }

        var totals = root.Descendants("Total")
            .Select(total => (string?)total.Attribute("Name") ?? string.Empty)
            .Where(name => ReportSchema.Identifier().IsMatch(name))
            .ToHashSet(StringComparer.Ordinal);
        var names = new Names(schema, totals);

        var output = new StringBuilder("<?xml version=\"1.0\" encoding=\"utf-8\"?>\r\n");
        Write(root, names, output, depth: 0);
        return output.ToString();
    }

    private static XElement Parse(string templateContent)
    {
        try
        {
            using var text = new StringReader(templateContent.Trim().TrimStart('\uFEFF'));
            using var reader = XmlReader.Create(text, new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null
            });
            return XDocument.Load(reader).Root!;
        }
        catch (XmlException ex)
        {
            throw new ReportTemplateException("Rapor şablonu geçerli bir XML değil.", ex);
        }
    }

    private static void Write(XElement element, Names names, StringBuilder output, int depth)
    {
        var name = element.Name.ToString();
        if (depth > 32 || !Elements.Contains(name) || (depth > 0 && name == "Report"))
        {
            throw Rejected($"'{name}' öğesi");
        }

        if (element.Nodes().OfType<XText>().Any(node => !string.IsNullOrWhiteSpace(node.Value)))
        {
            throw Rejected($"'{name}' öğesindeki metin içeriği");
        }

        // Veri kaynakları doğrulanır ama çıktıya şemadan yazılır; şema sonradan değişse de şablon çalışır.
        if (name == "TableDataSource")
        {
            output = new StringBuilder();
        }

        output.Append('<').Append(name);
        foreach (var attribute in element.Attributes())
        {
            var attributeName = attribute.Name.ToString();
            ValidateAttribute(name, attributeName, attribute.Value, names);
            output.Append(' ').Append(attributeName).Append("=\"");
            Escape(attribute.Value, output);
            output.Append('"');
        }

        output.Append('>');
        if (name == "Dictionary")
        {
            WriteDataSources(names.Schema, output);
        }
        else if (depth == 0 && element.Element("Dictionary") is null)
        {
            output.Append("<Dictionary>");
            WriteDataSources(names.Schema, output);
            output.Append("</Dictionary>\r\n");
        }

        foreach (var child in element.Elements())
        {
            Write(child, names, output, depth + 1);
        }

        output.Append("</").Append(name).Append(">\r\n");
    }

    // Adlar şema oluşturulurken doğrulandığı için burada kaçış gerekmez.
    private static void WriteDataSources(ReportSchema schema, StringBuilder output)
    {
        foreach (var source in schema.DataSources)
        {
            output.Append($"<TableDataSource Name=\"{source.Name}\" ReferenceName=\"{schema.Name}.{source.Name}\" DataType=\"System.Int32\" Enabled=\"true\">");
            foreach (var field in source.Fields)
            {
                output.Append($"<Column Name=\"{field.Name}\" DataType=\"{ReportSchema.ClrType(field.Type).FullName}\"/>");
            }

            output.Append("</TableDataSource>\r\n");
        }
    }

    private static void ValidateAttribute(string element, string name, string value, Names names)
    {
        var isAllowed = Attributes.Contains(name) || AttributeGroup().IsMatch(name);
        if (isAllowed)
        {
            isAllowed = name switch
            {
                // Nesne adları üretilen sınıfta alan adı olur.
                "Name" when element == "TableDataSource" => names.Schema.DataSources.Any(source => source.Name == value),
                "Name" when element != "Style" => ReportSchema.Identifier().IsMatch(value),
                "ScriptLanguage" => value == "CSharp",
                "ReferenceName" => names.Schema.DataSources.Any(source => value == $"{names.Schema.Name}.{source.Name}"),
                "DataType" => SafeDataType().IsMatch(value),
                "Image" => IsBase64(value),
                "Fill" or "TextFill" or "Watermark.TextFill" => FillTypes.Contains(value),
                "Format" => FormatTypes.Contains(value),
                "Barcode" => BarcodeTypes.Contains(value),
                _ when ExpressionAttributes.Contains(name) =>
                    Token().Match(value) is { Success: true } match &&
                    match.Length == value.Length &&
                    IsSafeToken(match.Groups[1].Value, names),
                _ => HasOnlySafeTokens(value, names)
            };
        }

        if (!isAllowed)
        {
            var shown = value.Length > 80 ? value[..80] + "…" : value;
            throw Rejected($"'{element}' öğesindeki {name}=\"{shown}\" değeri");
        }
    }

    private static bool HasOnlySafeTokens(string value, Names names)
    {
        // Çift çözülme ihtimaline karşı ham karakter kodu da kabul edilmez.
        if (value.Contains("&#", StringComparison.Ordinal))
        {
            return false;
        }

        return Token().Matches(value).All(match => IsSafeToken(match.Groups[1].Value, names)) &&
               Token().Replace(value, string.Empty).IndexOfAny(['[', ']']) < 0;
    }

    private static bool IsSafeToken(string token, Names names)
    {
        if (SystemVariables.Contains(token) || names.Totals.Contains(token))
        {
            return true;
        }

        return names.Schema.DataSources.Any(source =>
            token.StartsWith($"{source.Name}.", StringComparison.Ordinal) &&
            source.Fields.Any(field => field.Name == token[(source.Name.Length + 1)..]));
    }

    private static bool IsBase64(string value) =>
        Convert.TryFromBase64String(value, new byte[value.Length], out _);

    private static void Escape(string value, StringBuilder output)
    {
        foreach (var character in value)
        {
            switch (character)
            {
                case '&': output.Append("&amp;"); break;
                case '<': output.Append("&lt;"); break;
                case '>': output.Append("&gt;"); break;
                case '"': output.Append("&quot;"); break;
                case < ' ': output.Append("&#").Append((int)character).Append(';'); break;
                default: output.Append(character); break;
            }
        }
    }

    private static ReportTemplateException Rejected(string what) => new(
        $"Rapor şablonunda izin verilmeyen içerik var: {what}. " +
        "Şablonlarda kod, veri bağlantısı ve dış kaynak kullanılamaz; yalnızca yerleşim öğeleri ve " +
        "raporun tanımlı veri alanları desteklenir.");

    private sealed record Names(ReportSchema Schema, HashSet<string> Totals);
}
