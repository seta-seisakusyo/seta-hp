# 本番のバックアップを手元へ取りに行くタスクを Windows に登録する（#464）
#
#   powershell -ExecutionPolicy Bypass -File scripts\windows\register-pull-backup.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\windows\register-pull-backup.ps1 -At 21:00
#   powershell -ExecutionPolicy Bypass -File scripts\windows\register-pull-backup.ps1 -Unregister
#
# 毎日 -At の時刻（既定 12:30）に Git Bash で scripts/pull-backup.sh を実行する。
# その時刻にパソコンが止まっていたら、次に起動したときに実行する（StartWhenAvailable）。
# ログオン中だけ動く（ssh の鍵と設定はこのユーザーのものを使う）。管理者権限は不要。
param(
    [string]$At = "12:30",
    [switch]$Unregister
)
$ErrorActionPreference = 'Stop'
$taskName = 'seta-hp pull-backup'

if ($Unregister) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Output "タスク「$taskName」を削除しました。"
    return
}

$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$script = (Join-Path $repo 'scripts\pull-backup.sh') -replace '\\', '/'
if (-not (Test-Path $script)) { throw "pull-backup.sh が見つかりません: $script" }

$bash = @(
    (Join-Path $env:ProgramFiles 'Git\bin\bash.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Git\bin\bash.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Git\bin\bash.exe')
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $bash) { throw 'Git Bash (bash.exe) が見つかりません。Git for Windows を入れてください。' }

$action = New-ScheduledTaskAction -Execute $bash -Argument "-lc `"bash '$script'`""
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Description '本番（kaza-love.com）のバックアップを手元へ取りに行く。scripts/pull-backup.sh（#464）' -Force | Out-Null

Write-Output "タスク「$taskName」を登録しました（毎日 $At、止まっていた場合は次の起動時）。"
Write-Output "実行: $bash -lc `"bash '$script'`""
Write-Output "今すぐ試す: Start-ScheduledTask -TaskName '$taskName'"
