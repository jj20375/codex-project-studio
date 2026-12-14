using System.Globalization;
using System.Text.Json;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Accounts;
using {{projectName.pascal}}.Api.Modules.Audit;
using {{projectName.pascal}}.Api.Modules.Tenants.Data;

namespace {{projectName.pascal}}.Api.Modules.Tenants;

/// <summary>
/// 租戶的管理規則（只有平台管理員能使用）：建立租戶時一併建立預設角色與第一位管理員，全部成功才提交。
/// </summary>
/// <param name="repository">租戶資料。</param>
/// <param name="currentTenant">建立租戶的角色與管理員時暫時切換到新租戶。</param>
/// <param name="seeder">預設角色。</param>
/// <param name="accounts">帳號規則（電子郵件唯一、密碼長度）。</param>
/// <param name="audit">稽核紀錄。</param>
/// <param name="unitOfWork">交易。</param>
public sealed class TenantsService(
    ITenantRepository repository,
    ICurrentTenant currentTenant,
    RoleSeeder seeder,
    AccountsService accounts,
    IAuditTrail audit,
    IUnitOfWork unitOfWork) : ITenantProvisioner
{
    /// <summary>
    /// 列出全部租戶。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>租戶清單。</returns>
    public async Task<IReadOnlyList<TenantResponse>> ListAsync(CancellationToken cancellationToken) =>
        [.. (await repository.ListAsync(cancellationToken)).Select(row => ToResponse(row.Tenant, row.UserCount))];

    /// <summary>
    /// 建立租戶、預設角色與第一位管理員（系統管理員角色、整個租戶的資料範圍）。
    /// </summary>
    /// <param name="actor">平台管理員。</param>
    /// <param name="request">租戶與管理員內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>建立結果；名稱或電子郵件重複時什麼都不留下。</returns>
    public async Task<TenantResult> CreateAsync(Actor actor, CreateTenantRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var name = request.Name.Trim();
        if (await repository.NameTakenAsync(name, null, cancellationToken))
        {
            return new TenantResult(TenantOutcome.Conflict, Message: "已有同名租戶", ErrorCode: "tenant.name_taken");
        }

        try
        {
            return await unitOfWork.ExecuteAsync(async () =>
            {
                var tenant = await AddTenantAsync(name, cancellationToken);
                using (currentTenant.Use(tenant.Id))
                {
                    var roles = await seeder.EnsureAsync(cancellationToken);
                    var admin = await accounts.CreateUserAsync(
                        new CreateUserRequest(request.AdminEmail, request.AdminDisplayName, request.AdminPassword, roles[SeedRoles.Admin], DataScope.Tenant), actor, cancellationToken);
                    if (admin.Outcome != CreateUserOutcome.Created)
                    {
                        // 丟出例外讓交易還原，租戶與角色都不留下
                        throw new TenantCreationAbortedException(admin.Outcome);
                    }
                }

                audit.Record(new AuditEntry(actor, "tenant.create", "tenant", Id(tenant.Id), $"新增租戶 {tenant.Name}，管理員 {request.AdminEmail}", After: new { tenant.Name }));
                await repository.SaveChangesAsync(cancellationToken);
                return new TenantResult(TenantOutcome.Succeeded, ToResponse(tenant, 1));
            }, cancellationToken);
        }
        catch (TenantCreationAbortedException aborted)
        {
            return aborted.Outcome == CreateUserOutcome.EmailTaken
                ? new TenantResult(TenantOutcome.Conflict, Message: "這個電子郵件已經有帳號", ErrorCode: "user.email_taken")
                : new TenantResult(TenantOutcome.Invalid, Message: "管理員密碼須為 12 到 128 字", ErrorCode: "user.password_invalid");
        }
    }

    /// <summary>
    /// 修改租戶名稱、啟用狀態與權限上限；停用後該租戶的帳號在下一個請求即失效。
    /// </summary>
    /// <param name="actor">平台管理員。</param>
    /// <param name="tenantId">租戶。</param>
    /// <param name="request">新的內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>修改結果。</returns>
    public async Task<TenantResult> UpdateAsync(Actor actor, long tenantId, UpdateTenantRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var tenant = await repository.FindAsync(tenantId, cancellationToken);
        if (tenant is null)
        {
            return new TenantResult(TenantOutcome.NotFound, Message: "找不到這個租戶", ErrorCode: "tenant.not_found");
        }

        if (request.PermissionCeiling?.FirstOrDefault(code => PermissionCatalog.Find(code) is not { IsPlatform: false }) is { } unknown)
        {
            return new TenantResult(TenantOutcome.Invalid, Message: $"權限代號不存在：{unknown}", ErrorCode: "permission.unknown");
        }

        var name = request.Name.Trim();
        if (await repository.NameTakenAsync(name, tenantId, cancellationToken))
        {
            return new TenantResult(TenantOutcome.Conflict, Message: "已有同名租戶", ErrorCode: "tenant.name_taken");
        }

        var before = new { tenant.Name, tenant.IsActive, tenant.PermissionCeilingJson };
        tenant.Name = name;
        tenant.IsActive = request.IsActive;
        tenant.PermissionCeilingJson = request.PermissionCeiling is null ? null : JsonSerializer.Serialize(request.PermissionCeiling.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal));
        audit.Record(new AuditEntry(actor, "tenant.update", "tenant", Id(tenant.Id), $"修改租戶 {tenant.Name}", before, new { tenant.Name, tenant.IsActive, tenant.PermissionCeilingJson }));
        await repository.SaveChangesAsync(cancellationToken);
        var users = (await repository.ListAsync(cancellationToken)).First(row => row.Tenant.Id == tenantId).UserCount;
        return new TenantResult(TenantOutcome.Succeeded, ToResponse(tenant, users));
    }

    /// <inheritdoc />
    public Task<long> CreateTenantAsync(string name, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async () =>
        {
            var tenant = await AddTenantAsync(name, cancellationToken);
            using (currentTenant.Use(tenant.Id))
            {
                await seeder.EnsureAsync(cancellationToken);
            }

            return tenant.Id;
        }, cancellationToken);

    /// <summary>新增啟用中的租戶。</summary>
    private async Task<TenantEntity> AddTenantAsync(string name, CancellationToken cancellationToken)
    {
        var tenant = new TenantEntity { Name = name };
        await repository.AddAsync(tenant, cancellationToken);
        return tenant;
    }

    /// <summary>識別碼轉成稽核紀錄的字串。</summary>
    private static string Id(long id) => id.ToString(CultureInfo.InvariantCulture);

    /// <summary>轉成租戶契約。</summary>
    private static TenantResponse ToResponse(TenantEntity tenant, int userCount) =>
        new(tenant.Id, tenant.Name, tenant.IsActive, tenant.PermissionCeilingJson is { } json ? JsonSerializer.Deserialize<List<string>>(json) : null, userCount, tenant.CreatedAt);

    /// <summary>建立第一位管理員失敗，用來還原整個建立租戶的交易。</summary>
    /// <param name="outcome">失敗原因。</param>
    private sealed class TenantCreationAbortedException(CreateUserOutcome outcome) : Exception
    {
        /// <summary>失敗原因。</summary>
        public CreateUserOutcome Outcome { get; } = outcome;
    }
}
