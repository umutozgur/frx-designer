# frx-designer

FastReport Open Source `.frx` şablonları için, React uygulamalarına gömülebilen web tasarımcısı ve
şablonları güvenli biçimde PDF'e çeviren .NET kütüphanesi. Hiçbir projeye bağlı değildir.

| Klasör | İçerik |
|---|---|
| `web/` | `frx-designer` npm paketi (React ≥ 18, başka çalışma zamanı bağımlılığı yok) |
| `dotnet/FrxDesigner/` | `FrxDesigner` .NET paketi: veri şeması, şablon denetimi, hesaplama ifadeleri, grafik |
| [`dotnet/FrxPdf/`](dotnet/FrxPdf/README.md) | `FrxPdf` .NET paketi: seçilebilir metinli PDF motoru; tek başına da kullanılabilir |
| `dotnet/FrxDesigner.Demo/`, `web/demo/` | Çalışan örnek |

FastReport Online Designer'dan kod içermez; yalnızca MIT lisanslı `FastReport.OpenSource` motorunu kullanır.

## Örneği çalıştırma

```powershell
dotnet run --project dotnet/FrxDesigner.Demo
```
```powershell
npm --prefix web install
```
```powershell
npm --prefix web run dev
```

Adres: http://localhost:5260

## Başka projede kullanma

Paketleri üretin; çıkan dosyaları hedef projeye ekleyin (`dotnet pack` ayrıca bir NuGet kaynağı ister, aynı makinede
`ProjectReference` daha kolaydır).

```powershell
dotnet pack dotnet/FrxPdf -c Release -o artifacts
```
```powershell
dotnet pack dotnet/FrxDesigner -c Release -o artifacts
```
```powershell
npm --prefix web run build
```
```powershell
npm pack ./web --pack-destination artifacts
```

**Sunucu.** Raporun kullanabileceği alanlar bir kez tanımlanır:

```csharp
var schema = new ReportSchema("App",
    new ReportDataSource("Orders", "Siparişler",
    [
        new("Customer", "Müşteri"),
        new("Amount", "Tutar", ReportFieldType.Decimal)
    ]));

var safe = TemplateSanitizer.Sanitize(template, schema);   // kaydetmeden önce
var data = schema.CreateDataSet();
data.Tables["Orders"]!.Rows.Add("Ayşe Yılmaz", 75.50m);
byte[] pdf = ReportRenderer.RenderPdf(template, schema, data);
```

Firma logosu gibi veriyle gelen resimler için `ReportFieldType.Image` kullanılır; değeri PNG veya JPEG baytlarıdır (`byte[]`).

Şema JSON'a yazılırken `JsonStringEnumConverter` gerekir (alan tipleri metin olarak gider).
Saklama, yetki ve tenant kontrolü uygulamanın işidir; örnek sunucuda kimlik doğrulaması yoktur.

**Web.**

```tsx
import { ReportDesigner } from 'frx-designer';
import 'frx-designer/styles.css';

<div style={{ height: '100vh' }}>
  <ReportDesigner
    template={template}      // .frx metni; boşsa yeni rapor
    schema={schema}
    onSave={(frx) => api.save(frx)}
    onPreview={(frx) => api.preview(frx)}   // Promise<Blob>
  />
</div>
```

İngilizce için `messages={en}`, yazı tipleri için `fonts={[...]}`, çıkış uyarısı için `onDirtyChange` verilir. İndirilen
dosyaların adı `fileName` ile değişir.

Kısayollar: Ctrl+S kaydet, Ctrl+Z/Y geri al/yinele, Ctrl+C/V/D kopyala/yapıştır/çoğalt, Ctrl+A tümünü seç, oklar taşı
(Shift ile 0,1 mm), Ctrl+tekerlek yakınlaştır, sürüklerken Alt yapışmayı kapatır. Tabloda ilk tıklama tabloyu, ikincisi
hücreyi seçer; çift tıklama yazıyı açar, Tab sonraki hücreye geçer, Shift+tıklama birleştirilecek hücreleri seçer.

## Hesaplama ifadeleri

Metin, tablo hücresi, barkod, toplam, gruplama ve grafikte kullanılır; tasarımcıda **fx** düğmesiyle yazılır.

```
[[Orders.Quantity] * [Orders.Price] * 1.20]
[IIf([Orders.Amount] > 1000, "Büyük", "Küçük")]
[FormatDateTime(AddDays([Orders.Date], 30), "dd.MM.yyyy")]
```

İşleçler: `+ - * / %`, `== != > < >= <=`, `&& || !`, parantez. İşlevler: `IIf`, `Round`, `Abs`, `Floor`, `Ceiling`, `Minimum`,
`Maximum`, `UpperCase`, `LowerCase`, `Trim`, `Length`, `Substring`, `Year`, `Month`, `Day`, `AddDays`, `FormatNumber`,
`FormatDateTime`. Sıfıra bölme gibi hesaplanamayan sonuç boş basılır.

**Koşullar.** Sağ paneldeki "Koşullar" bölümünde nesne ya da bant yalnızca bir koşul tutarsa basılır (`[Orders.Amount] > 0`),
metin ve hücrelerin yazı ile dolgu rengi koşula bağlanır. Bir satırın tamamı için satırdaki nesneler birlikte seçilir. Gizlenen
satır boşluk bırakmaz ama toplamlara katılır; birden çok renk koşulu tutarsa ilki uygulanır.

## Grafik

Sütun, yatay çubuk, çizgi ve pasta. Seçilen kaynağın bütün kayıtlarını kategoriye göre toplar, sayar ya da ortalar; gruba
göre süzülmez. Pastada sekizden çok dilim "Diğer"de toplanır. `ChartObject` bu kitaplığa özeldir: şablon FastReport'un
kendi tasarımcısında tanınmaz.

## Güvenlik

FastReport şablondaki ifadeleri C# olarak derler; denetlenmemiş şablon sunucuda kod çalıştırabilir. `RenderPdf` şablonu
her seferinde denetler. İzin listesinde yalnızca yerleşim öğeleri ve şemadaki alanlar vardır; script, veri bağlantısı
ve dış resim adresi reddedilir. Hesaplama ifadeleri kendi küçük dilinde çözümlenir ve yalnızca `ReportFunctions` çağrılarına
çevrilir; yazılan metin koda olduğu gibi geçmez. `TemplateSanitizer` listesine öğe eklerken bunu koruyun.

## Linux / Docker

`libgdiplus`, `fontconfig`, `fonts-liberation` ve `fonts-dejavu-core` kurulu olmalı, `DOTNET_SYSTEM_DRAWING_ENABLEUNIXSUPPORT=1`
ayarlanmalıdır. Arial, Times New Roman ve Courier New yoksa aynı ölçülerdeki Liberation karşılıkları kullanılır; ₺ simgesi
DejaVu'dan gelir. Grafikteki sayılar ve biçimsiz tarihler sunucunun diline göre yazılır: Türkçe için uygulama başında
`CultureInfo.DefaultThreadCurrentCulture` değerini `tr-TR` yapın.

## Bilinen sınırlar

- PDF motorunun sınırları için: [FrxPdf](dotnet/FrxPdf/README.md#sınırlar).
- Barkod türleri: QR Code, Datamatrix, Code128, Code39, EAN13, EAN8. Türkçe karakter yalnızca QR kodda basılır; türe
  uymayan değer o barkodun yerine kırmızı hata yazısı çıkarır, boş değer hiç basılmaz. Tasarım ekranındaki çizim temsilidir.
- Alt rapor ve çapraz tablo (matrix) yoktur. Tasarımcı bunları içeren dosyayı
  bozmadan açar, ancak sunucu denetimi kabul etmez.

## Lisans

[MIT](LICENSE)
