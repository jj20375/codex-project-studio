using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 某一種業務資料（例如報價單）的附件授權。附件能不能看、能不能上傳由所屬資料決定：業務模組實作這個介面並註冊成 Scoped，
/// 檢查操作者對那筆資料的權限與資料範圍；沒有註冊的類型一律拒絕。
/// </summary>
public interface IFileOwnerPolicy
{
    /// <summary>業務資料類型代號（snake_case，例如 quote），對應 file_attachments.owner_type。</summary>
    string OwnerType { get; }

    /// <summary>
    /// 操作者對這筆業務資料的附件有哪些權限。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="ownerId">業務資料識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>可否查看與上傳；業務資料不存在或不在資料範圍內時兩者皆為 false。</returns>
    Task<FileOwnerAccess> CheckAsync(Actor actor, long ownerId, CancellationToken cancellationToken);
}

/// <summary>
/// 對某筆業務資料附件的權限。
/// </summary>
/// <param name="CanRead">可以列出與下載。</param>
/// <param name="CanWrite">可以上傳與刪除。</param>
/// <param name="OnlyOwnFiles">只看得到、刪得了自己上傳的檔案（資料範圍為 own 的使用者）。</param>
public sealed record FileOwnerAccess(bool CanRead, bool CanWrite, bool OnlyOwnFiles = false)
{
    /// <summary>沒有任何權限。</summary>
    public static FileOwnerAccess None { get; } = new(false, false);
}

/// <summary>
/// 內建的「檔案庫」：不掛在任何業務資料上的共用檔案（owner_id 固定為 0）。資料範圍為整個租戶的人看得到全部，其他人只看得到自己上傳的。
/// </summary>
/// <param name="scopes">操作者的資料範圍。</param>
public sealed class LibraryFileOwner(IAccessScopeResolver scopes) : IFileOwnerPolicy
{
    /// <summary>類型代號。</summary>
    public const string Type = "library";

    /// <inheritdoc />
    public string OwnerType => Type;

    /// <inheritdoc />
    public async Task<FileOwnerAccess> CheckAsync(Actor actor, long ownerId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        if (ownerId != 0)
        {
            return FileOwnerAccess.None;
        }

        var scope = await scopes.ResolveAsync(actor.UserId, cancellationToken);
        return new FileOwnerAccess(true, true, OnlyOwnFiles: scope.Scope != DataScope.Tenant);
    }
}

/// <summary>
/// 附件的權限；實際能看哪些附件還要經過所屬業務資料的 <see cref="IFileOwnerPolicy"/>。
/// </summary>
public sealed class FilePermissionGroup : IPermissionGroup
{
    /// <summary>查看與下載附件。</summary>
    public const string FileRead = "file.read";

    /// <summary>上傳附件。</summary>
    public const string FileCreate = "file.create";

    /// <summary>刪除附件。</summary>
    public const string FileDelete = "file.delete";

    /// <inheritdoc />
    public IEnumerable<PermissionDefinition> Definitions =>
    [
        new(FileRead, "附件", "查看"),
        new(FileCreate, "附件", "上傳"),
        new(FileDelete, "附件", "刪除"),
    ];
}
