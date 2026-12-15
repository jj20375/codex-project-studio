using System.Text.RegularExpressions;
using {{projectName.pascal}}.Api.Modules.Files;

namespace {{projectName.pascal}}.Api.Tests.Modules.Files;

/// <summary>
/// API 與檔案服務允許的檔案類型必須一致：API 允許但檔案服務不認得的類型會在上傳時才失敗，反過來則會收下 API 不打算接受的檔案。
/// </summary>
public sealed partial class FileTypesConsistencyTests
{
    /// <summary>檔案服務的類型清單，相對於專案根目錄。</summary>
    private const string MediaFileTypes = "apps/media-server/src/file-types.ts";

    [Fact]
    public void AllowedTypes_MatchTheMediaServer()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, MediaFileTypes)))
        {
            directory = directory.Parent;
        }

        Assert.True(directory is not null, $"找不到 {MediaFileTypes}");
        var source = File.ReadAllText(Path.Combine(directory.FullName, MediaFileTypes));
        var media = MediaEntry().Matches(source).ToDictionary(match => match.Groups["ext"].Value, match => match.Groups["type"].Value, StringComparer.Ordinal);

        Assert.NotEmpty(media);
        Assert.Equal(FileTypes.All.Keys.Order(StringComparer.Ordinal), media.Keys.Order(StringComparer.Ordinal));
        foreach (var (extension, contentType) in FileTypes.All)
        {
            Assert.Equal(contentType, media[extension]);
        }
    }

    [Theory]
    [InlineData("報價單.PDF", "pdf")]
    [InlineData("archive.tar.gz", "gz")]
    [InlineData("noextension", "")]
    [InlineData("trailing.", "")]
    public void ExtensionOf_UsesTheLastDotInLowerCase(string fileName, string expected) => Assert.Equal(expected, FileTypes.ExtensionOf(fileName));

    /// <summary>檔案服務清單中的一列：「  pdf: { contentType: 'application/pdf', …」。</summary>
    [GeneratedRegex(@"^\s{2}(?<ext>[a-z0-9]+): \{ contentType: '(?<type>[^']+)'", RegexOptions.Multiline)]
    private static partial Regex MediaEntry();
}
