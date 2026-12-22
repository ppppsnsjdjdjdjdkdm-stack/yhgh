param(
    [Parameter(Mandatory = $true)][string]$AppDir
)

$ErrorActionPreference = "Stop"

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop "سبورة.lnk"
$targetPath = Join-Path $AppDir "run.bat"
$iconPath = Join-Path $AppDir "assets\sabboura.ico"

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $targetPath
$shortcut.WorkingDirectory = $AppDir
$shortcut.Description = "سبورة — استوديو فيديوهات الشرح العربية"
if (Test-Path -LiteralPath $iconPath) {
    $shortcut.IconLocation = "$iconPath,0"
}
$shortcut.Save()
Write-Host "تم إنشاء/تحديث الاختصار على سطح المكتب: $shortcutPath"
