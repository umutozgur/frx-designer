namespace FrxDesigner;

/// <summary>Şablon geçersiz veya izin verilmeyen içerik taşıyor. Mesaj kullanıcıya gösterilebilir.</summary>
public sealed class ReportTemplateException(string message, Exception? inner = null) : Exception(message, inner);
