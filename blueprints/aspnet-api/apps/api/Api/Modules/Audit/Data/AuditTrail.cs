using System.Text.Json;
using System.Text.Json.Serialization;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Audit.Data;

/// <summary>
/// 把稽核紀錄加進目前的資料庫內容，隨呼叫端下一次儲存一起寫入。
/// </summary>
/// <param name="db">與業務資料共用的資料庫內容。</param>
/// <param name="timeProvider">時間來源。</param>
public sealed class AuditTrail(AppDbContext db, TimeProvider timeProvider) : IAuditTrail
{
    /// <summary>變更內容的 JSON 格式：與 API 回應一致（camelCase、列舉存成字串）。</summary>
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) } };

    /// <inheritdoc />
    public void Record(AuditEntry entry)
    {
        ArgumentNullException.ThrowIfNull(entry);
        db.AuditLogs.Add(new AuditLogEntity
        {
            ActorUserId = entry.Actor?.UserId,
            ActorName = entry.Actor?.Name ?? "系統",
            Action = entry.Action,
            TargetType = entry.TargetType,
            TargetId = entry.TargetId,
            Summary = entry.Summary,
            BeforeJson = entry.Before is null ? null : JsonSerializer.Serialize(entry.Before, _json),
            AfterJson = entry.After is null ? null : JsonSerializer.Serialize(entry.After, _json),
            CreatedAt = timeProvider.GetUtcNow().UtcDateTime,
        });
    }
}
