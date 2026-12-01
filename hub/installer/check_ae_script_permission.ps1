# ============================================================
# 检测 After Effects 是否允许脚本写入文件和访问网络
#
# AE 把这个开关保存在：
#   %APPDATA%\Adobe\After Effects\<版本>\Adobe After Effects <版本> 设置.txt
# 不同语言/版本的配置文件名会变化，所以按偏好键查找，不写死文件名。
# ============================================================
param(
  [string]$PrefsRoot = "",
  [string]$OutputPath = "",
  [switch]$FailWhenDisabled,
  [switch]$Quiet
)

$ErrorActionPreference = "Stop"

if (-not $PrefsRoot) {
  $PrefsRoot = Join-Path $env:APPDATA "Adobe\After Effects"
}

$items = @()
if (Test-Path -LiteralPath $PrefsRoot) {
  $versionDirs = @(Get-ChildItem -LiteralPath $PrefsRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name)
  foreach ($versionDir in $versionDirs) {
    $files = @(Get-ChildItem -LiteralPath $versionDir.FullName -File -Filter "*.txt" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
    foreach ($file in $files) {
      $match = Select-String -LiteralPath $file.FullName -Pattern '^\s*"Pref_SCRIPTING_FILE_NETWORK_SECURITY"\s*=\s*"([01])"' -ErrorAction SilentlyContinue | Select-Object -First 1
      if (-not $match) { continue }
      $value = [string]$match.Matches[0].Groups[1].Value
      $items += [ordered]@{
        version = [string]$versionDir.Name
        enabled = ($value -eq "1")
        value = $value
        file = [string]$file.FullName
      }
      break
    }
  }
}

$disabledItems = @($items | Where-Object { -not $_.enabled })
$status = if ($items.Count -eq 0) { "unknown" } elseif ($disabledItems.Count -gt 0) { "disabled" } else { "enabled" }
$result = [ordered]@{
  schemaVersion = 1
  checkedAt = (Get-Date).ToString("o")
  status = $status
  prefsRoot = $PrefsRoot
  items = @($items)
}

if ($OutputPath) {
  $parent = Split-Path -Parent $OutputPath
  if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  [IO.File]::WriteAllText(
    $OutputPath,
    ($result | ConvertTo-Json -Depth 6),
    (New-Object System.Text.UTF8Encoding($false))
  )
}

if (-not $Quiet) {
  if ($items.Count -eq 0) {
    Write-Host "未检测到 After Effects 脚本权限配置（可能还没有启动过 AE）。" -ForegroundColor Yellow
  } else {
    foreach ($item in $items) {
      $label = if ($item.enabled) { "已开启" } else { "未开启" }
      $color = if ($item.enabled) { "Green" } else { "Yellow" }
      Write-Host ("AE {0} 脚本写入/网络权限：{1}" -f $item.version, $label) -ForegroundColor $color
    }
  }
}

if ($FailWhenDisabled -and $status -eq "disabled") {
  exit 2
}
