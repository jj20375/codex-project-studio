using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 驗證稽核欄位與軟刪除：建立與更新時間、操作者由資料層寫入，建立資訊不能被改寫，刪除改成填 deleted_at 且查詢預設排除。
/// 使用只含一張示範表的獨立資料庫內容，不依賴任何業務模組。
/// </summary>
public sealed class AuditColumnsTests : IDisposable
{
    private readonly SqliteConnection _connection = new("DataSource=:memory:");
    private readonly TestClock _clock = new();
    private readonly HttpContextAccessor _accessor = new();

    public AuditColumnsTests() => _connection.Open();

    [Fact]
    public async Task Add_StampsTimesAndActor()
    {
        SignIn(7);
        await using var db = CreateContext();
        var note = new NoteEntity { Title = "第一筆" };
        db.Notes.Add(note);
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);

        var now = _clock.GetUtcNow().UtcDateTime;
        Assert.Equal(now, note.CreatedAt);
        Assert.Equal(note.CreatedAt, note.UpdatedAt);
        Assert.Equal(7, note.CreatedBy);
        Assert.Equal(7, note.UpdatedBy);
    }

    [Fact]
    public async Task Update_KeepsCreationAndStampsUpdater()
    {
        SignIn(7);
        await using var db = CreateContext();
        var note = new NoteEntity { Title = "第一筆" };
        db.Notes.Add(note);
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        var created = note.CreatedAt;

        _clock.Advance(TimeSpan.FromMinutes(5));
        SignIn(8);
        note.Title = "改過";
        note.CreatedAt = created.AddDays(-1);
        note.CreatedBy = 99;
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);

        await using var fresh = CreateContext();
        var saved = await fresh.Notes.SingleAsync(TestContext.Current.CancellationToken);
        Assert.Equal(created, saved.CreatedAt);
        Assert.Equal(7, saved.CreatedBy);
        Assert.Equal(_clock.GetUtcNow().UtcDateTime, saved.UpdatedAt);
        Assert.Equal(8, saved.UpdatedBy);
        Assert.Equal(DateTimeKind.Utc, saved.UpdatedAt.Kind);
    }

    [Fact]
    public async Task Remove_SoftDeletesAndHidesFromQueries()
    {
        SignIn(7);
        await using var db = CreateContext();
        db.Notes.AddRange(new NoteEntity { Title = "保留" }, new NoteEntity { Title = "刪除" });
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);

        db.Notes.Remove(await db.Notes.SingleAsync(note => note.Title == "刪除", TestContext.Current.CancellationToken));
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);

        await using var fresh = CreateContext();
        Assert.Equal(["保留"], await fresh.Notes.Select(note => note.Title).ToListAsync(TestContext.Current.CancellationToken));
        var deleted = await fresh.Notes.IgnoreQueryFilters().SingleAsync(note => note.Title == "刪除", TestContext.Current.CancellationToken);
        Assert.Equal(_clock.GetUtcNow().UtcDateTime, deleted.DeletedAt);
        Assert.Equal(7, deleted.DeletedBy);
    }

    [Fact]
    public void Model_AddsCommentsAndDatetimePrecision()
    {
        using var db = CreateContext();
        var entity = db.GetService<IDesignTimeModel>().Model.FindEntityType(typeof(NoteEntity))!;

        foreach (var name in new[] { "CreatedAt", "UpdatedAt", "CreatedBy", "UpdatedBy", "DeletedAt", "DeletedBy" })
        {
            Assert.False(string.IsNullOrWhiteSpace(entity.FindProperty(name)!.GetComment()), $"{name} 缺少資料庫註解");
        }

        Assert.Equal(6, entity.FindProperty("CreatedAt")!.GetPrecision());
        Assert.Equal(6, entity.FindProperty("DeletedAt")!.GetPrecision());
    }

    public void Dispose() => _connection.Dispose();

    /// <summary>以指定帳號登入，模擬已驗證的請求。</summary>
    private void SignIn(long userId) => _accessor.HttpContext = new DefaultHttpContext
    {
        User = new ClaimsPrincipal(new ClaimsIdentity(AuthClaims.CreateClaims(new AccessTokenSubject(userId, "測試", 1, Guid.NewGuid(), [])), "test")),
    };

    /// <summary>建立共用同一個記憶體資料庫的資料庫內容；第一次建立時建表。</summary>
    private NotesContext CreateContext()
    {
        var options = new DbContextOptionsBuilder<NotesContext>()
            .UseSqlite(_connection)
            .AddInterceptors(new AuditStampInterceptor(_clock, _accessor))
            .Options;
        var context = new NotesContext(options);
        context.Database.EnsureCreated();
        return context;
    }

    /// <summary>示範用的業務表：有完整稽核欄位並採軟刪除。</summary>
    private sealed class NoteEntity : IHasTimestamps, IHasActors, ISoftDeletable
    {
        public long Id { get; set; }

        public required string Title { get; set; }

        public DateTime CreatedAt { get; set; }

        public DateTime UpdatedAt { get; set; }

        public long? CreatedBy { get; set; }

        public long? UpdatedBy { get; set; }

        public DateTime? DeletedAt { get; set; }

        public long? DeletedBy { get; set; }
    }

    /// <summary>只含示範表的資料庫內容，套用與正式資料庫內容相同的時間欄位設定與稽核欄位擴充。</summary>
    private sealed class NotesContext(DbContextOptions<NotesContext> options) : DbContext(options)
    {
        public DbSet<NoteEntity> Notes => Set<NoteEntity>();

        protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder) =>
            configurationBuilder.Properties<DateTime>().HavePrecision(6).HaveConversion<UtcDateTimeConverter>();

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<NoteEntity>().ToTable("notes", table => table.HasComment("示範筆記"));
            // 擴充不讀取資料庫內容本身，示範表不需要 AppDbContext
            new AuditColumnsModelContributor().Apply(modelBuilder, null!);
        }
    }
}
