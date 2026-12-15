using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 時間點欄位一律以 UTC 存取：寫入時把本地時間轉成 UTC（未標示時區的值視為 UTC），讀回時標成 UTC。
/// MariaDB 的 DATETIME(6) 與 SQL Server 的 datetime2(6) 不帶時區，少了這一步讀回的值會是 Unspecified，序列化成 JSON 時不帶 Z，前端會誤當成本地時間；PostgreSQL 的 timestamptz 則只接受 UTC 的值。
/// </summary>
public sealed class UtcDateTimeConverter() : ValueConverter<DateTime, DateTime>(
    value => value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc),
    value => DateTime.SpecifyKind(value, DateTimeKind.Utc));
