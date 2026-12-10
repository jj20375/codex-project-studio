using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Infrastructure.Tenancy;

/// <summary>
/// 從目前請求已驗證的 access token 讀取租戶；命令列與背景工作沒有請求時為 null。
/// </summary>
/// <param name="accessor">目前的 HTTP 請求。</param>
public sealed class ClaimsCurrentTenant(IHttpContextAccessor accessor) : ICurrentTenant
{
    private readonly Stack<long?> _overrides = new();

    /// <inheritdoc />
    public long? TenantId => _overrides.Count > 0 ? _overrides.Peek() : AuthClaims.TenantId(accessor.HttpContext?.User);

    /// <inheritdoc />
    public IDisposable Use(long? tenantId)
    {
        _overrides.Push(tenantId);
        return new Restore(_overrides);
    }

    /// <summary>離開切換範圍時移除最後一次切換。</summary>
    /// <param name="overrides">切換堆疊。</param>
    private sealed class Restore(Stack<long?> overrides) : IDisposable
    {
        /// <inheritdoc />
        public void Dispose() => overrides.Pop();
    }
}
