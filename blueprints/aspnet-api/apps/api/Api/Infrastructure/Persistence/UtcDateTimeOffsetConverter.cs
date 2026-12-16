using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// DateTimeOffset 欄位以 UTC 的 DateTime 存入資料庫，讀回時為位移 0 的 DateTimeOffset。
/// 三種資料庫因此用同一種時間型別（MariaDB DATETIME(6)、PostgreSQL timestamptz(6)、SQL Server datetime2(6)），
/// 也避開 PostgreSQL 拒絕寫入非 UTC 位移、SQL Server 改用 datetimeoffset 的差異。
/// </summary>
public sealed class UtcDateTimeOffsetConverter() : ValueConverter<DateTimeOffset, DateTime>(
    value => value.UtcDateTime,
    value => new DateTimeOffset(DateTime.SpecifyKind(value, DateTimeKind.Utc)));
