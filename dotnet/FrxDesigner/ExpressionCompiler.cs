using System.Globalization;
using System.Text;

namespace FrxDesigner;

/// <summary>
/// Şablondaki hesaplama ifadesini kendi küçük dilinde çözümler ve yalnızca <see cref="ReportFunctions"/>
/// çağrılarından oluşan C# üretir. Kullanıcının yazdığı hiçbir metin koda olduğu gibi geçmez; bu yüzden
/// ifadeyle kod çalıştırılamaz. Yazım FastReport'unkinin alt kümesidir: <c>[Orders.Quantity] * [Orders.Price]</c>.
/// </summary>
internal sealed class ExpressionCompiler(string text, ReportSchema schema, IReadOnlySet<string> totals)
{
    private enum Kind { Number, Text, Date, Boolean }

    private readonly record struct Value(Kind Kind, string Code);

    private const string Call = "global::FrxDesigner.ReportFunctions.";
    private const int MaxLength = 2000;
    private const int MaxDepth = 40;

    // Parametre türleri: N sayı, T metin, D tarih; '?' sonrası isteğe bağlıdır.
    private static readonly Dictionary<string, (string Parameters, Kind Result)> Functions = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Round"] = ("N?N", Kind.Number), ["Abs"] = ("N", Kind.Number), ["Floor"] = ("N", Kind.Number), ["Ceiling"] = ("N", Kind.Number),
        ["Minimum"] = ("NN", Kind.Number), ["Maximum"] = ("NN", Kind.Number),
        ["UpperCase"] = ("T", Kind.Text), ["LowerCase"] = ("T", Kind.Text), ["Trim"] = ("T", Kind.Text),
        ["Length"] = ("T", Kind.Number), ["Substring"] = ("TN?N", Kind.Text),
        ["Year"] = ("D", Kind.Number), ["Month"] = ("D", Kind.Number), ["Day"] = ("D", Kind.Number), ["AddDays"] = ("DN", Kind.Date),
        ["FormatNumber"] = ("N?N", Kind.Text), ["FormatDateTime"] = ("DT", Kind.Text)
    };

    private int _position;
    private int _depth;

    /// <exception cref="FormatException">İfade yazım ya da tür hatası içeriyor; mesaj kullanıcıya gösterilebilir.</exception>
    /// <param name="isCondition">Sonuç doğru ya da yanlış olmalıdır.</param>
    public string Compile(bool isCondition = false)
    {
        if (text.Length > MaxLength) throw new FormatException("İfade çok uzun.");
        var value = Or();
        Skip();
        if (_position < text.Length) throw new FormatException($"'{text[_position]}' beklenmiyordu.");
        if (isCondition && value.Kind != Kind.Boolean) throw new FormatException("Koşul doğru ya da yanlış sonuç vermelidir, örneğin [Alan] > 0.");
        return value.Code;
    }

    /// <summary>Açılan köşeli parantezin kapandığı yer; iç içe parantezler ve tırnaklı metin gözetilir. Yoksa -1.</summary>
    public static int FindEnd(string text, int start)
    {
        int depth = 0;
        var quoted = false;
        for (var i = start; i < text.Length; i++)
        {
            // Tırnak yalnızca ifadenin içinde anlamlıdır: [Alan] adında tırnak bulunamaz.
            if (text[i] == '"') quoted = !quoted;
            else if (quoted) continue;
            else if (text[i] == '[') depth++;
            else if (text[i] == ']' && --depth == 0) return i;
        }

        return -1;
    }

    private Value Or()
    {
        var left = And();
        while (Take("||")) left = Logic("Or", left, And());
        return left;
    }

    private Value And()
    {
        var left = Comparison();
        while (Take("&&")) left = Logic("And", left, Comparison());
        return left;
    }

    private Value Comparison()
    {
        var left = Sum();
        foreach (var (symbol, name) in new[] { ("==", "Equal"), ("!=", "NotEqual"), (">=", "GreaterOrEqual"), ("<=", "LessOrEqual"), (">", "Greater"), ("<", "Less"), ("=", "Equal") })
        {
            if (!Take(symbol)) continue;
            var right = Sum();
            if (left.Kind != right.Kind) throw new FormatException($"{Name(left.Kind)} ile {Name(right.Kind)} karşılaştırılamaz.");
            return new Value(Kind.Boolean, $"{Call}{name}({left.Code}, {right.Code})");
        }

        return left;
    }

    private Value Sum()
    {
        var left = Product();
        while (true)
        {
            if (Take("+"))
            {
                var right = Product();
                left = (left.Kind, right.Kind) switch
                {
                    (Kind.Number, Kind.Number) => new Value(Kind.Number, $"{Call}Add({left.Code}, {right.Code})"),
                    (Kind.Date, Kind.Number) => new Value(Kind.Date, $"{Call}AddDays({left.Code}, {right.Code})"),
                    (Kind.Text, _) or (_, Kind.Text) => new Value(Kind.Text, $"{Call}Join({AsText(left)}, {AsText(right)})"),
                    _ => throw new FormatException($"{Name(left.Kind)} ile {Name(right.Kind)} toplanamaz.")
                };
            }
            else if (Take("-"))
            {
                var right = Product();
                left = (left.Kind, right.Kind) switch
                {
                    (Kind.Number, Kind.Number) => new Value(Kind.Number, $"{Call}Subtract({left.Code}, {right.Code})"),
                    (Kind.Date, Kind.Date) => new Value(Kind.Number, $"{Call}Days({left.Code}, {right.Code})"),
                    (Kind.Date, Kind.Number) => new Value(Kind.Date, $"{Call}AddDays({left.Code}, {Call}Negate({right.Code}))"),
                    _ => throw new FormatException($"{Name(left.Kind)} değerinden {Name(right.Kind)} çıkarılamaz.")
                };
            }
            else
            {
                return left;
            }
        }
    }

    private Value Product()
    {
        var left = Unary();
        while (true)
        {
            var name = Take("*") ? "Multiply" : Take("/") ? "Divide" : Take("%") ? "Remainder" : null;
            if (name is null) return left;
            var right = Unary();
            left = new Value(Kind.Number, $"{Call}{name}({Expect(left, Kind.Number)}, {Expect(right, Kind.Number)})");
        }
    }

    private Value Unary()
    {
        if (++_depth > MaxDepth) throw new FormatException("İfade çok derin iç içe.");
        try
        {
            if (Take("-")) return new Value(Kind.Number, $"{Call}Negate({Expect(Unary(), Kind.Number)})");
            if (Take("!")) return new Value(Kind.Boolean, $"{Call}Not({Expect(Unary(), Kind.Boolean)})");
            return Primary();
        }
        finally
        {
            _depth--;
        }
    }

    private Value Primary()
    {
        Skip();
        if (_position >= text.Length) throw new FormatException("İfade yarım kalmış.");
        if (Take("("))
        {
            var inner = Or();
            Close(")");
            return inner;
        }

        return text[_position] switch
        {
            '[' => Field(),
            '"' => Literal(),
            >= '0' and <= '9' => Number(),
            _ when char.IsAsciiLetter(text[_position]) => Function(),
            var other => throw new FormatException($"'{other}' beklenmiyordu.")
        };
    }

    private Value Field()
    {
        var end = text.IndexOf(']', _position);
        if (end < 0) throw new FormatException("']' eksik.");
        var name = text[(_position + 1)..end];
        _position = end + 1;
        if (totals.Contains(name)) return new Value(Kind.Number, $"{Call}Number((object)[{name}])");
        if (TemplateSanitizer.SystemVariables.Contains(name))
        {
            return name switch
            {
                "Date" => new Value(Kind.Date, $"{Call}Date((object)[Date])"),
                "PageN" or "PageNofM" => new Value(Kind.Text, $"{Call}Text((object)[{name}])"),
                _ => new Value(Kind.Number, $"{Call}Number((object)[{name}])")
            };
        }

        var field = schema.Find(name) ?? throw new FormatException($"'{name}' adında bir alan yok.");
        var kind = field.Type switch
        {
            ReportFieldType.Int32 or ReportFieldType.Decimal => Kind.Number,
            ReportFieldType.DateTime => Kind.Date,
            ReportFieldType.Boolean => Kind.Boolean,
            _ => Kind.Text
        };
        return new Value(kind, $"{Call}{kind}((object)[{name}])");
    }

    private Value Literal()
    {
        var end = text.IndexOf('"', _position + 1);
        if (end < 0) throw new FormatException("Kapanış tırnağı eksik.");
        var code = new StringBuilder("\"");
        foreach (var character in text.AsSpan(_position + 1, end - _position - 1))
        {
            // Harf ve rakam dışındakiler kod olarak yazılır; böylece metin tırnaktan çıkamaz.
            if (char.IsAsciiLetterOrDigit(character)) code.Append(character);
            else code.Append($"\\u{(int)character:X4}");
        }

        _position = end + 1;
        return new Value(Kind.Text, code.Append('"').ToString());
    }

    private Value Number()
    {
        var start = _position;
        while (_position < text.Length && (char.IsAsciiDigit(text[_position]) || text[_position] == '.')) _position++;
        var written = text[start.._position];
        if (!decimal.TryParse(written, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var number))
        {
            throw new FormatException($"'{written}' geçerli bir sayı değil.");
        }

        return new Value(Kind.Number, number.ToString(CultureInfo.InvariantCulture) + "m");
    }

    private Value Function()
    {
        var start = _position;
        while (_position < text.Length && char.IsAsciiLetterOrDigit(text[_position])) _position++;
        var name = text[start.._position];
        if (name.Equals("true", StringComparison.OrdinalIgnoreCase) || name.Equals("false", StringComparison.OrdinalIgnoreCase))
        {
            return new Value(Kind.Boolean, name.ToLowerInvariant());
        }

        var isCondition = name.Equals("IIf", StringComparison.OrdinalIgnoreCase);
        var known = Functions.Keys.FirstOrDefault(key => key.Equals(name, StringComparison.OrdinalIgnoreCase));
        if (known is null && !isCondition) throw new FormatException($"'{name}' adında bir işlev yok. Alan adları [ ] içinde yazılır.");

        if (!Take("(")) throw new FormatException($"'{name}' işlevinden sonra '(' eksik.");
        var arguments = new List<Value>();
        if (!Take(")"))
        {
            do arguments.Add(Or());
            while (Take(",") || Take(";"));
            Close(")");
        }

        if (isCondition)
        {
            if (arguments.Count != 3) throw new FormatException("IIf üç değer ister: koşul, doğruysa, değilse.");
            var (yes, no) = (arguments[1], arguments[2]);
            if (yes.Kind != no.Kind) (yes, no) = (new Value(Kind.Text, AsText(yes)), new Value(Kind.Text, AsText(no)));
            return new Value(yes.Kind, $"({Expect(arguments[0], Kind.Boolean)} ? {yes.Code} : {no.Code})");
        }

        var (parameters, result) = Functions[known!];
        var types = parameters.Replace("?", "");
        var required = parameters.IndexOf('?') is >= 0 and var optional ? optional : types.Length;
        if (arguments.Count < required || arguments.Count > types.Length)
        {
            throw new FormatException($"'{known}' işlevine {(required == types.Length ? $"{required}" : $"{required} ya da {types.Length}")} değer verilmelidir.");
        }

        var codes = arguments.Select((argument, index) => Expect(argument, types[index] switch { 'N' => Kind.Number, 'D' => Kind.Date, _ => Kind.Text }));
        return new Value(result, $"{Call}{known}({string.Join(", ", codes)})");
    }

    private static Value Logic(string name, Value left, Value right) =>
        new(Kind.Boolean, $"{Call}{name}({Expect(left, Kind.Boolean)}, {Expect(right, Kind.Boolean)})");

    private static string Expect(Value value, Kind kind) => value.Kind == kind
        ? value.Code
        : kind == Kind.Text ? AsText(value) : throw new FormatException($"{Name(kind)} beklenen yerde {Name(value.Kind).ToLower(CultureInfo.GetCultureInfo("tr-TR"))} var.");

    private static string AsText(Value value) => value.Kind == Kind.Text ? value.Code : $"{Call}Text({value.Code})";

    private static string Name(Kind kind) => kind switch
    {
        Kind.Number => "Sayı",
        Kind.Text => "Metin",
        Kind.Date => "Tarih",
        _ => "Koşul"
    };

    private void Close(string symbol)
    {
        if (!Take(symbol)) throw new FormatException($"'{symbol}' eksik.");
    }

    private bool Take(string symbol)
    {
        Skip();
        if (string.CompareOrdinal(text, _position, symbol, 0, symbol.Length) != 0) return false;
        _position += symbol.Length;
        return true;
    }

    private void Skip()
    {
        while (_position < text.Length && char.IsWhiteSpace(text[_position])) _position++;
    }
}
