using System.ComponentModel;
using System.Globalization;

namespace FrxDesigner;

/// <summary>
/// Şablon ifadelerinden üretilen kodun çağırdığı işlevler; doğrudan kullanılmak için değildir.
/// Hesaplanamayan sonuç (sıfıra bölme, taşma, boş değer) raporu durdurmaz, boş basılır.
/// </summary>
[EditorBrowsable(EditorBrowsableState.Never)]
public static class ReportFunctions
{
    public static decimal? Number(object? value)
    {
        try
        {
            return value is null or DBNull ? null : Convert.ToDecimal(value, CultureInfo.CurrentCulture);
        }
        catch (Exception exception) when (exception is FormatException or InvalidCastException or OverflowException)
        {
            return null;
        }
    }

    public static DateTime? Date(object? value) => value is null or DBNull ? null : Convert.ToDateTime(value, CultureInfo.CurrentCulture);
    public static bool Boolean(object? value) => value is not (null or DBNull) && Convert.ToBoolean(value, CultureInfo.CurrentCulture);

    public static string Text(object? value) => value switch
    {
        null or DBNull => "",
        decimal number => number.ToString("0.############", CultureInfo.CurrentCulture),
        DateTime date => date.ToString("d", CultureInfo.CurrentCulture),
        true => "Evet",
        false => "Hayır",
        _ => value.ToString() ?? ""
    };

    public static decimal? Add(decimal? a, decimal? b) => Try(() => a + b);
    public static decimal? Subtract(decimal? a, decimal? b) => Try(() => a - b);
    public static decimal? Multiply(decimal? a, decimal? b) => Try(() => a * b);
    public static decimal? Divide(decimal? a, decimal? b) => b == 0 ? null : Try(() => a / b);
    public static decimal? Remainder(decimal? a, decimal? b) => b == 0 ? null : Try(() => a % b);
    public static decimal? Negate(decimal? a) => -a;

    public static bool Equal<T>(T a, T b) => EqualityComparer<T>.Default.Equals(a, b);
    public static bool NotEqual<T>(T a, T b) => !Equal(a, b);
    public static bool Greater<T>(T a, T b) => Compare(a, b) > 0;
    public static bool Less<T>(T a, T b) => Compare(a, b) < 0;
    public static bool GreaterOrEqual<T>(T a, T b) => Compare(a, b) >= 0;
    public static bool LessOrEqual<T>(T a, T b) => Compare(a, b) <= 0;
    public static bool And(bool a, bool b) => a && b;
    public static bool Or(bool a, bool b) => a || b;
    public static bool Not(bool a) => !a;

    // Para tutarlarında beklenen yuvarlama: 2,345 → 2,35.
    public static decimal? Round(decimal? a, decimal? digits = 0) =>
        a is { } value ? Math.Round(value, Digits(digits), MidpointRounding.AwayFromZero) : null;

    public static decimal? Abs(decimal? a) => a is { } value ? Math.Abs(value) : null;
    public static decimal? Floor(decimal? a) => a is { } value ? Math.Floor(value) : null;
    public static decimal? Ceiling(decimal? a) => a is { } value ? Math.Ceiling(value) : null;
    public static decimal? Minimum(decimal? a, decimal? b) => a is null || b is null ? null : Math.Min(a.Value, b.Value);
    public static decimal? Maximum(decimal? a, decimal? b) => a is null || b is null ? null : Math.Max(a.Value, b.Value);

    public static string Join(string a, string b) => a + b;
    public static string UpperCase(string text) => text.ToUpper(CultureInfo.CurrentCulture);
    public static string LowerCase(string text) => text.ToLower(CultureInfo.CurrentCulture);
    public static string Trim(string text) => text.Trim();
    public static decimal? Length(string text) => text.Length;

    public static string Substring(string text, decimal? start, decimal? length = int.MaxValue)
    {
        var from = (int)Math.Clamp(start ?? 0, 0, text.Length);
        return text.Substring(from, (int)Math.Clamp(length ?? 0, 0, text.Length - from));
    }

    public static decimal? Year(DateTime? date) => date?.Year;
    public static decimal? Month(DateTime? date) => date?.Month;
    public static decimal? Day(DateTime? date) => date?.Day;
    public static decimal? Days(DateTime? a, DateTime? b) => (a - b)?.Days;

    public static DateTime? AddDays(DateTime? date, decimal? days)
    {
        try
        {
            return date is { } value && days is { } count ? value.AddDays((double)count) : null;
        }
        catch (ArgumentOutOfRangeException)
        {
            return null;
        }
    }

    public static string FormatNumber(decimal? number, decimal? digits = 2) => number?.ToString($"N{Digits(digits)}", CultureInfo.CurrentCulture) ?? "";

    public static string FormatDateTime(DateTime? date, string format)
    {
        try
        {
            return date?.ToString(format, CultureInfo.CurrentCulture) ?? "";
        }
        catch (FormatException)
        {
            return "";
        }
    }

    private static int Digits(decimal? digits) => (int)Math.Clamp(digits ?? 0, 0, 10);

    private static int? Compare<T>(T a, T b) =>
        a is null || b is null ? null :
        a is string first && b is string second ? string.Compare(first, second, StringComparison.CurrentCulture) : Comparer<T>.Default.Compare(a, b);

    private static decimal? Try(Func<decimal?> calculate)
    {
        try
        {
            // 1'e bölmek sondaki sıfırları atar: 2,100 değil 2,1 basılır.
            return calculate() / 1.0000000000000000000000000000m;
        }
        catch (OverflowException)
        {
            return null;
        }
    }
}
