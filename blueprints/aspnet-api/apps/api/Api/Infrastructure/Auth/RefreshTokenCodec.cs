using System.Security.Cryptography;
using System.Text;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// refresh token 的產生與雜湊。token 是 32 位元組的隨機值（不是 JWT，沒有可解析的內容），資料庫只存它的 SHA-256 雜湊，
/// 因此資料庫外洩也無法反推出可用的 token；隨機值本身熵足夠，不需要加鹽或慢雜湊。
/// </summary>
public static class RefreshTokenCodec
{
    /// <summary>
    /// 產生一個新的 refresh token。
    /// </summary>
    /// <returns>要交給瀏覽器的 token 原文，以及要存進資料庫的雜湊。</returns>
    public static (string Token, string Hash) Generate()
    {
        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return (token, Hash(token));
    }

    /// <summary>
    /// 計算 token 的雜湊（小寫十六進位，64 字元）。
    /// </summary>
    /// <param name="token">token 原文。</param>
    /// <returns>雜湊。</returns>
    public static string Hash(string token) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
