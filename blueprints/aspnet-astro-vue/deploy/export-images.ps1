# 在開發機（Windows）建置 linux/amd64 映像並打包成單一 tar.gz，供離線部署（macOS／Linux 用 export-images.sh）。本檔為藍圖固定檔。
# 目標機只需要這份專案（不含 .git、node_modules、backups）加上這個檔案，不用 .NET SDK、Node，也不必連 Docker Hub。
#
#   .\deploy\export-images.ps1 -Environment demo                 讀 deploy/.env.demo 的 IMAGE_TAG 與 OUTER_BASE_PATH
#   .\deploy\export-images.ps1 -Environment demo -Tag 20261214-1  指定這一版的標籤（回退時用得到）
#   .\deploy\export-images.ps1 -SkipBuild                       只重新打包目前已存在的映像
param([string]$Environment = '', [string]$Tag = '', [switch]$SkipBuild, [string]$Platform = 'linux/amd64')
. (Join-Path $PSScriptRoot 'compose-lib.ps1')

Assert-Docker
$project = Conf 'PROJECT'
# 標籤與路徑前綴必須與目標機 deploy/.env.<環境> 一致，否則 deploy 會找不到映像或判定前綴不符。
$basePath = ''
$siteUrl = ''
if ($Environment) {
  $profilePath = Join-Path $script:RepoRoot "deploy/.env.$Environment"
  if (-not (Test-Path -LiteralPath $profilePath)) { $profilePath = "$profilePath.example" }
  if (-not (Test-Path -LiteralPath $profilePath)) { Fail "找不到 deploy/.env.$Environment。" }
  if (-not $Tag) { $Tag = Get-EnvValue 'IMAGE_TAG' $profilePath }
  $basePath = Get-EnvValue 'OUTER_BASE_PATH' $profilePath
  $siteUrl = Get-EnvValue 'PUBLIC_SITE_URL' $profilePath
}
if (-not $Tag) { $Tag = 'latest' }
if ($Tag -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$') { Fail "映像標籤只能包含英數、底線、點與連字號：$Tag" }

$built = @(Get-AppImages | ForEach-Object { "$($_.Name):$Tag" })
$pulled = @(Get-BaseImages)
if (-not $SkipBuild) {
  Info "建置應用程式映像（$Platform，標籤 $Tag，路徑前綴 $basePath）…"
  if (-not (Build-Images $Tag $basePath $Platform $siteUrl)) { Fail '映像建置失敗。' }
  foreach ($image in $pulled) {
    # 本機已有目標平台內容就不再下載；docker save --platform 在該平台內容不在本機時一定會失敗，用它判斷最可靠。
    $probe = [IO.Path]::GetTempFileName()
    $present = (Invoke-Quiet 'docker' @('save', '--platform', $Platform, '-o', $probe, $image)).Code -eq 0
    Remove-Item -LiteralPath $probe -ErrorAction SilentlyContinue
    if (-not $present -and (Invoke-Native 'docker' @('pull', '--platform', $Platform, $image)) -ne 0) { Fail "取不到 $image（$Platform）。" }
  }
}

Info '驗證映像架構…'
$archError = $false
foreach ($image in ($built + $pulled)) {
  $probe = [IO.Path]::GetTempFileName()
  $result = Invoke-Quiet 'docker' @('save', '--platform', $Platform, '-o', $probe, $image)
  Remove-Item -LiteralPath $probe -ErrorAction SilentlyContinue
  if ($result.Code -eq 0) { Write-Host "  [OK] $image" } else { Write-Host "  [X] $image" -ForegroundColor Red; $archError = $true }
}
if ($archError) { Fail "有映像沒有 $Platform 內容，載到目標機會啟動失敗。請不帶 -SkipBuild 重新執行。" }

$distDir = Join-Path $script:RepoRoot 'deploy/dist'
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$tar = Join-Path $distDir "$project-images-$stamp.tar"
$out = "$tar.gz"
Info "打包成 $out …"
if ((Invoke-Native 'docker' (@('save', '--platform', $Platform, '-o', $tar) + $built + $pulled)) -ne 0) { Fail '匯出映像失敗。' }
# 以 .NET 壓縮成 gzip：PowerShell 的管線會改寫二進位資料，不能用管線接 gzip。docker load 可直接讀 .tar.gz。
$source = [IO.File]::OpenRead($tar)
$target = [IO.File]::Create($out)
$gzip = New-Object IO.Compression.GZipStream($target, [IO.Compression.CompressionMode]::Compress)
try { $source.CopyTo($gzip) } finally { $gzip.Dispose(); $target.Dispose(); $source.Dispose() }
Remove-Item -LiteralPath $tar

Write-Host ''
Write-Host '==== 匯出完成 ====' -ForegroundColor Green
Write-Host "映像檔：$out（$([math]::Round((Get-Item $out).Length / 1MB)) MB，標籤 $Tag）"
Write-Host '交給目標機：這份專案（不含 .git、node_modules、backups）＋這個檔案（放進 deploy\dist\）'
Write-Host "目標機執行：.\deploy\deploy.ps1 -Environment $Environment -Offline（Linux 主機：./deploy/deploy.sh --environment=$Environment --offline）"
exit 0
