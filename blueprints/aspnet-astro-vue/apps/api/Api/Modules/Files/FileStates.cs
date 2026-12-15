namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>檔案狀態。</summary>
public enum FileStatus
{
    /// <summary>已建立、等待檔案服務確認。</summary>
    Uploading,

    /// <summary>檔案服務已確認存好，可以下載。</summary>
    Ready,
}

/// <summary>上傳方式；換發 token 時沿用同一種。</summary>
public enum FileUploadMode
{
    /// <summary>一次送出整個檔案；存成 single，與分段上傳區分。</summary>
    [System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1720:Identifier contains type name", Justification = "上傳方式的名稱，不是型別")]
    Single,

    /// <summary>分段上傳（需要分段上傳能力）。</summary>
    Chunked,
}
