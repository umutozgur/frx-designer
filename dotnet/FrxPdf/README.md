# FrxPdf

FastReport Open Source raporlarını gerçek PDF'e yazan bağımsız kütüphane. Tasarımcıya ihtiyaç duymaz; hazır bir
FastReport projesinde ücretsiz `PdfSimple` paketinin yerine tek başına kullanılabilir.

```csharp
report.Prepare();
report.Export(new FrxPdf.PdfExport { Title = "Siparişler" }, stream);
```

- Metin seçilebilir, aranabilir ve kopyalanabilir; yazı tipleri yalnızca kullanılan harfleriyle gömülür.
- Çizgi, tablo, barkod ve grafikler vektördür. Yalnızca resimler ile geçişli ve desenli dolgular resim olarak yazılır.
- Satırlar, FastReport'un yüksekliği hesaplarken kullandığı ölçümle bölünür.
- FastReport dışında bağımlılığı yoktur.

## Sınırlar

- Yalnızca TrueType (`.ttf`, `.ttc`) yazı tipleri; OpenType/CFF (`.otf`) yerine benzer bir yazı tipi kullanılır.
- Arapça ve İbranice gibi sağdan sola ya da birleşen yazılar doğru dizilmez.
- Şifreleme, dijital imza, PDF/A, bağlantı ve yer imi yoktur.
- Linux'ta `libgdiplus`, `fontconfig`, `fonts-liberation` ve `fonts-dejavu-core` gerekir.

## Lisans

MIT
