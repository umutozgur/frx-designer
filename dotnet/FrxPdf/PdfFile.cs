using System.Globalization;
using System.IO.Compression;
using System.Text;

namespace FrxPdf;

/// <summary>PDF nesnelerini sırayla akışa yazar ve sonunda çapraz başvuru tablosunu ekler.</summary>
internal sealed class PdfFile
{
    private readonly Stream _output;
    private readonly List<long> _offsets = [];
    private long _position;

    public PdfFile(Stream output)
    {
        _output = output;
        Raw("%PDF-1.7\n");
        Raw([(byte)'%', 0xE2, 0xE3, 0xCF, 0xD3, (byte)'\n']);
    }

    /// <summary>Henüz yazılmamış bir nesneye numara ayırır.</summary>
    public int Reserve()
    {
        _offsets.Add(0);
        return _offsets.Count;
    }

    public int Add(string body)
    {
        var id = Reserve();
        Write(id, body);
        return id;
    }

    public void Write(int id, string body)
    {
        _offsets[id - 1] = _position;
        Raw($"{id} 0 obj\n{body}\nendobj\n");
    }

    public int AddStream(string entries, byte[] data, bool compress = true)
    {
        if (compress)
        {
            using var buffer = new MemoryStream();
            using (var zlib = new ZLibStream(buffer, CompressionLevel.Optimal, leaveOpen: true))
            {
                zlib.Write(data);
            }

            data = buffer.ToArray();
            entries += " /Filter /FlateDecode";
        }

        var id = Reserve();
        _offsets[id - 1] = _position;
        Raw($"{id} 0 obj\n<< {entries} /Length {data.Length} >>\nstream\n");
        Raw(data);
        Raw("\nendstream\nendobj\n");
        return id;
    }

    public void Finish(int catalog, int info)
    {
        var start = _position;
        var table = new StringBuilder($"xref\n0 {_offsets.Count + 1}\n0000000000 65535 f \n");
        foreach (var offset in _offsets)
        {
            table.Append(offset.ToString("D10", CultureInfo.InvariantCulture)).Append(" 00000 n \n");
        }

        var key = Convert.ToHexString(Guid.NewGuid().ToByteArray());
        Raw($"{table}trailer\n<< /Size {_offsets.Count + 1} /Root {catalog} 0 R /Info {info} 0 R /ID [<{key}> <{key}>] >>\nstartxref\n{start}\n%%EOF\n");
        _output.Flush();
    }

    public static string Number(double value)
    {
        var text = Math.Round(value, 3).ToString("0.###", CultureInfo.InvariantCulture);
        return text == "-0" ? "0" : text;
    }

    /// <summary>Metni PDF dizgesine çevirir (UTF-16, onaltılık).</summary>
    public static string Text(string value) => $"<FEFF{Convert.ToHexString(Encoding.BigEndianUnicode.GetBytes(value))}>";

    private void Raw(string text) => Raw(Encoding.Latin1.GetBytes(text));

    private void Raw(byte[] data)
    {
        _output.Write(data);
        _position += data.Length;
    }
}
