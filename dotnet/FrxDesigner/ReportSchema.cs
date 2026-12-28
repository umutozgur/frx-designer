using System.Data;
using System.Text.RegularExpressions;

namespace FrxDesigner;

public enum ReportFieldType { String, Int32, Decimal, DateTime, Boolean }

/// <param name="Label">Tasarımcıda kullanıcıya gösterilen ad.</param>
public sealed record ReportField(string Name, string Label, ReportFieldType Type = ReportFieldType.String);

public sealed record ReportDataSource(string Name, string Label, IReadOnlyList<ReportField> Fields);

/// <summary>
/// Bir raporun kullanabileceği veri alanları. Şablonlar yalnızca burada tanımlı alanlara erişebilir;
/// aynı şema web tasarımcısına da JSON olarak verilir.
/// </summary>
public sealed partial class ReportSchema
{
    public ReportSchema(string name, params ReportDataSource[] dataSources)
    {
        // Adlar FastReport'un ürettiği koda girer; bu yüzden düz tanımlayıcı olmak zorundadır.
        foreach (var identifier in dataSources
                     .SelectMany(source => source.Fields.Select(field => field.Name).Append(source.Name))
                     .Append(name))
        {
            if (!Identifier().IsMatch(identifier))
            {
                throw new ArgumentException($"'{identifier}' geçerli bir ad değil; harf, rakam ve alt çizgi kullanın.");
            }
        }

        Name = name;
        DataSources = dataSources;
    }

    public string Name { get; }

    public IReadOnlyList<ReportDataSource> DataSources { get; }

    /// <summary>Şemaya uygun boş tabloları oluşturur; satırları uygulama ekler.</summary>
    public DataSet CreateDataSet()
    {
        var dataSet = new DataSet(Name);
        foreach (var source in DataSources)
        {
            var table = dataSet.Tables.Add(source.Name);
            foreach (var field in source.Fields)
            {
                table.Columns.Add(field.Name, ClrType(field.Type));
            }
        }

        return dataSet;
    }

    /// <summary>"Kaynak.Alan" adındaki alanı bulur.</summary>
    internal ReportField? Find(string path) => DataSources
        .Where(source => path.StartsWith($"{source.Name}.", StringComparison.Ordinal))
        .SelectMany(source => source.Fields.Where(field => field.Name == path[(source.Name.Length + 1)..]))
        .FirstOrDefault();

    internal static Type ClrType(ReportFieldType type) => type switch
    {
        ReportFieldType.Int32 => typeof(int),
        ReportFieldType.Decimal => typeof(decimal),
        ReportFieldType.DateTime => typeof(DateTime),
        ReportFieldType.Boolean => typeof(bool),
        _ => typeof(string)
    };

    [GeneratedRegex(@"^[\p{L}_][\p{L}\p{Nd}_]*\z")]
    internal static partial Regex Identifier();
}
