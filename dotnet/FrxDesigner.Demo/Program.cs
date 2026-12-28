using System.Text;
using System.Text.Json.Serialization;
using FrxDesigner;

// Örnek sunucu: şablonu dosyada tutar ve sahte veriyle önizleme üretir. Kimlik doğrulaması YOKTUR;
// gerçek uygulamada bu uçlar o uygulamanın yetki ve müşteri (tenant) kontrolüyle yazılmalıdır.
var builder = WebApplication.CreateBuilder(args);
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));
var app = builder.Build();

var schema = new ReportSchema("Demo",
    new ReportDataSource("Company", "Firma", [new("Name", "Firma Adı"), new("Phone", "Telefon")]),
    new ReportDataSource("Orders", "Siparişler",
    [
        new("OrderNo", "Sipariş No"),
        new("OrderDate", "Tarih", ReportFieldType.DateTime),
        new("Customer", "Müşteri"),
        new("Service", "Hizmet"),
        new("Quantity", "Adet", ReportFieldType.Int32),
        new("Amount", "Tutar", ReportFieldType.Decimal)
    ]));

var templatePath = Path.Combine(app.Environment.ContentRootPath, "App_Data", "orders.frx");

app.MapGet("/api/schema", () => schema);

app.MapGet("/api/template", async () =>
    Results.Text(File.Exists(templatePath) ? await File.ReadAllTextAsync(templatePath) : "", "application/xml", Encoding.UTF8));

app.MapPut("/api/template", (HttpRequest request) => HandleAsync(request, async template =>
{
    var safeTemplate = TemplateSanitizer.Sanitize(template, schema);
    Directory.CreateDirectory(Path.GetDirectoryName(templatePath)!);
    await File.WriteAllTextAsync(templatePath, safeTemplate);
    return Results.NoContent();
}));

app.MapPost("/api/preview", (HttpRequest request) => HandleAsync(request, template =>
    Task.FromResult(Results.File(ReportRenderer.RenderPdf(template, schema, SampleData()), "application/pdf"))));

app.Run();

static async Task<IResult> HandleAsync(HttpRequest request, Func<string, Task<IResult>> action)
{
    using var reader = new StreamReader(request.Body, Encoding.UTF8);
    try
    {
        return await action(await reader.ReadToEndAsync());
    }
    catch (ReportTemplateException exception)
    {
        return Results.Problem(exception.Message, statusCode: StatusCodes.Status400BadRequest);
    }
}

System.Data.DataSet SampleData()
{
    var data = schema.CreateDataSet();
    data.Tables["Company"]!.Rows.Add("Örnek Kuru Temizleme", "0212 000 00 00");
    string[] customers = ["Ayşe Yılmaz", "Çağrı Öztürk", "İpek Şahin", "Gökhan Işık"];
    string[] services = ["Ütü", "Yıkama", "Kuru temizleme"];
    for (var i = 0; i < 90; i++)
    {
        data.Tables["Orders"]!.Rows.Add($"S-{1001 + i}", new DateTime(2026, 1, 1).AddDays(i / 4),
            customers[i % customers.Length], services[i % services.Length], 1 + i % 5, 75.50m + i * 12.25m);
    }

    return data;
}
