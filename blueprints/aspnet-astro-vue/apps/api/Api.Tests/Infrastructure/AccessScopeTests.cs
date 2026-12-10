using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 驗證資料範圍：部門範圍在沒有部門時退回 own，查詢過濾與單筆檢查結果一致。
/// </summary>
public sealed class AccessScopeTests
{
    private static readonly Record[] _records =
    [
        new(1, OwnerUserId: 7, DepartmentId: null),
        new(2, OwnerUserId: 8, DepartmentId: 10),
        new(3, OwnerUserId: 8, DepartmentId: 11),
        new(4, OwnerUserId: 9, DepartmentId: null),
    ];

    [Theory]
    [InlineData(DataScope.Own, new long[] { 1 })]
    [InlineData(DataScope.Department, new long[] { 1, 2 })]
    [InlineData(DataScope.DepartmentTree, new long[] { 1, 2, 3 })]
    [InlineData(DataScope.Tenant, new long[] { 1, 2, 3, 4 })]
    public async Task Resolver_ExpandsDepartmentsAndQueryAndSingleChecksAgree(DataScope scope, long[] expected)
    {
        var resolver = new AccessScopeResolver(new FixedAccess(scope), new TwoLevelDepartments(userDepartment: 10));

        var resolved = await resolver.ResolveAsync(7, TestContext.Current.CancellationToken);

        Assert.Equal(expected, _records.AsQueryable().VisibleTo(resolved).Select(record => record.Id));
        Assert.Equal(expected, _records.Where(record => record.IsVisibleTo(resolved)).Select(record => record.Id));
    }

    [Theory]
    [InlineData(DataScope.Department)]
    [InlineData(DataScope.DepartmentTree)]
    public async Task Resolver_FallsBackToOwnWithoutADepartment(DataScope scope)
    {
        var resolver = new AccessScopeResolver(new FixedAccess(scope), new NoDepartmentDirectory());

        var resolved = await resolver.ResolveAsync(7, TestContext.Current.CancellationToken);

        Assert.Equal(DataScope.Own, resolved.Scope);
        Assert.Equal([1L], _records.AsQueryable().VisibleTo(resolved).Select(record => record.Id));
    }

    /// <summary>測試用的業務資料。</summary>
    private sealed record Record(long Id, long OwnerUserId, long? DepartmentId) : IScopedRecord;

    /// <summary>固定資料範圍的授權。</summary>
    private sealed class FixedAccess(DataScope scope) : IAccessEvaluator
    {
        public Task<UserAccess?> GetAsync(long userId, CancellationToken cancellationToken) =>
            Task.FromResult<UserAccess?>(new UserAccess(userId, null, null, scope, new HashSet<string>()));
    }

    /// <summary>部門 10 底下有部門 11。</summary>
    private sealed class TwoLevelDepartments(long userDepartment) : IDepartmentDirectory
    {
        public Task<long?> DepartmentOfAsync(long userId, CancellationToken cancellationToken) => Task.FromResult<long?>(userDepartment);

        public Task<IReadOnlySet<long>> SubtreeAsync(long departmentId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlySet<long>>(departmentId == 10 ? new HashSet<long> { 10, 11 } : new HashSet<long> { departmentId });
    }
}
