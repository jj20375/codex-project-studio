using Microsoft.AspNetCore.Authorization;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 授權政策的要求：目前帳號的有效權限必須包含指定代號。
/// </summary>
/// <param name="permission">權限代號。</param>
public sealed class PermissionRequirement(string permission) : IAuthorizationRequirement
{
    /// <summary>權限代號。</summary>
    public string Permission { get; } = permission;
}

/// <summary>
/// 每次請求依資料庫計算的有效權限判斷，改角色、加權或禁止後立即生效；未授權的功能預設拒絕。
/// </summary>
/// <param name="access">有效授權。</param>
public sealed class PermissionAuthorizationHandler(IAccessEvaluator access) : AuthorizationHandler<PermissionRequirement>
{
    /// <inheritdoc />
    protected override async Task HandleRequirementAsync(AuthorizationHandlerContext context, PermissionRequirement requirement)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(requirement);
        var cancellationToken = (context.Resource as HttpContext)?.RequestAborted ?? CancellationToken.None;
        if (AuthClaims.UserId(context.User) is { } userId
            && await access.GetAsync(userId, cancellationToken) is { } current
            && current.Permissions.Contains(requirement.Permission))
        {
            context.Succeed(requirement);
        }
    }
}
