using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 最新消息的後台權限；公開端點不需要權限。
/// </summary>
public sealed class NewsPermissionGroup : IPermissionGroup
{
    /// <summary>查看後台消息列表（含未發布）。</summary>
    public const string NewsPostRead = "news_post.read";

    /// <summary>新增消息。</summary>
    public const string NewsPostCreate = "news_post.create";

    /// <summary>修改與發布消息。</summary>
    public const string NewsPostUpdate = "news_post.update";

    /// <summary>刪除消息。</summary>
    public const string NewsPostDelete = "news_post.delete";

    /// <inheritdoc />
    public IEnumerable<PermissionDefinition> Definitions =>
    [
        new(NewsPostRead, "最新消息", "查看"),
        new(NewsPostCreate, "最新消息", "新增"),
        new(NewsPostUpdate, "最新消息", "修改"),
        new(NewsPostDelete, "最新消息", "刪除"),
    ];
}
