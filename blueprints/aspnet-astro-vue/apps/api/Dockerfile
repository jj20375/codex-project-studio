# API 映像：SDK 階段還原與發行，執行階段只含 ASP.NET 執行環境，以非 root 執行。建置內容根目錄為專案根目錄。
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# .editorconfig 要一起複製：其中把 Migrations 標成產生的程式碼，少了它 Release 建置會把 migration 的分析警告當成錯誤
COPY global.json Directory.Build.props .editorconfig ./
COPY apps/api/Api/Api.csproj apps/api/Api/
# 資料庫 provider 依 Dialects/ 內的實作決定（Api.csproj 的條件），還原套件前要先有這個資料夾
COPY apps/api/Api/Infrastructure/Persistence/Dialects/ apps/api/Api/Infrastructure/Persistence/Dialects/
RUN dotnet restore apps/api/Api/Api.csproj
COPY apps/api/Api/ apps/api/Api/
RUN dotnet publish apps/api/Api/Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app ./
USER $APP_UID
EXPOSE 8080
# 一次性指令（migrate、create-admin）以 docker compose run api <指令> 執行，參數接在這裡之後
ENTRYPOINT ["dotnet", "{{projectName.pascal}}.Api.dll"]
