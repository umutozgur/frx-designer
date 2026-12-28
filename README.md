# frx-designer

FastReport Open Source `.frx` şablonları için, React uygulamalarına gömülebilen web tasarımcısı ve
şablonları güvenli biçimde PDF'e çeviren .NET kütüphanesi. Hiçbir projeye bağlı değildir.

| Klasör | İçerik |
|---|---|
| `web/` | `frx-designer` npm paketi (React ≥ 18, başka çalışma zamanı bağımlılığı yok) |
| `dotnet/FrxDesigner/` | `FrxDesigner` .NET paketi: veri şeması, şablon denetimi, PDF üretimi |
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

## Güvenlik

FastReport şablondaki ifadeleri C# olarak derler; denetlenmemiş şablon sunucuda kod çalıştırabilir. `RenderPdf` şablonu
her seferinde denetler. İzin listesinde yalnızca yerleşim öğeleri ve şemadaki alanlar vardır; script, veri bağlantısı,
hesaplama ifadesi ve dış resim adresi reddedilir. `TemplateSanitizer` listesine öğe eklerken bunu koruyun.

## Linux / Docker

`libgdiplus`, `fontconfig` ve şablonlarda kullanılan yazı tipleri kurulu olmalıdır. `fonts-liberation` ekleyin:
Arial, Times New Roman ve Courier New yoksa kütüphane aynı ölçülerdeki Liberation karşılıklarını kullanır. Yalnızca
`fonts-dejavu` varsa metinler ekrandakinden geniş çıkar.

## Bilinen sınırlar

- Ücretsiz `PdfSimple` sayfaları resim olarak yazar: PDF'te metin seçilemez ve aranamaz.
- Barkod türleri: QR Code, Datamatrix, Code128, Code39, EAN13, EAN8. Türkçe karakter yalnızca QR kodda basılır; türe
  uymayan değer o barkodun yerine kırmızı hata yazısı çıkarır, boş değer hiç basılmaz. Tasarım ekranındaki çizim temsilidir.
- Alt rapor, çapraz tablo (matrix), grafik ve hesaplama ifadesi yoktur. Tasarımcı bunları içeren dosyayı
  bozmadan açar, ancak sunucu denetimi kabul etmez.

## Lisans

[MIT](LICENSE)
