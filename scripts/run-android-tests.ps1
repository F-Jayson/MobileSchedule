# 运行 Android 端测试（JVM 单测 + 可选设备测试）
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts/run-android-tests.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/run-android-tests.ps1 -Device
#   powershell -ExecutionPolicy Bypass -File scripts/run-android-tests.ps1 -Device -Offline
#
# 说明：
#   - 不带 -Device 时只跑 JVM 单测（无需设备，可在任意开发机执行）。
#   - 带 -Device 时会先检查 adb 是否连有设备，没有设备则跳过并给出提示，
#     不会让整条命令以失败结束。
#   - 本仓库存在 52 个仪器测试文件（app/src/androidTest），必须连真机或模拟器才能执行。

param(
    [switch]$Device,
    [switch]$Offline
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$gradleArgs = @('--console=plain')
if ($Offline) { $gradleArgs += '--offline' }

Write-Host '== 1/3 JVM 单元测试 ==' -ForegroundColor Cyan
& .\gradlew.bat :app:testDebugUnitTest @gradleArgs
if ($LASTEXITCODE -ne 0) {
    Write-Host 'JVM 单元测试失败' -ForegroundColor Red
    exit $LASTEXITCODE
}

$resultsDir = Join-Path $repoRoot 'app/build/test-results/testDebugUnitTest'
if (Test-Path $resultsDir) {
    $totals = [ordered]@{ tests = 0; failures = 0; errors = 0; skipped = 0; classes = 0 }
    Get-ChildItem $resultsDir -Filter '*.xml' | ForEach-Object {
        $xml = [xml](Get-Content $_.FullName)
        $suite = $xml.testsuite
        $totals.classes += 1
        $totals.tests += [int]$suite.tests
        $totals.failures += [int]$suite.failures
        $totals.errors += [int]$suite.errors
        $totals.skipped += [int]$suite.skipped
    }
    Write-Host ("JVM 汇总：{0} 个测试类 / {1} 项 / 失败 {2} / 错误 {3} / 跳过 {4}" -f `
        $totals.classes, $totals.tests, $totals.failures, $totals.errors, $totals.skipped) -ForegroundColor Green
}

if (-not $Device) {
    Write-Host '未指定 -Device，跳过设备端仪器测试。' -ForegroundColor Yellow
    exit 0
}

Write-Host '== 2/3 检查设备 ==' -ForegroundColor Cyan
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
if (-not (Test-Path $adb)) {
    $adb = 'adb'
}
$devices = $null
try {
    $devices = & $adb devices 2>$null | Select-String -Pattern "\sdevice$"
} catch {
    Write-Host '未找到 adb，跳过仪器测试（请确认 Android SDK platform-tools 在 PATH 或默认安装目录）。' -ForegroundColor Yellow
    exit 0
}
if (-not $devices) {
    Write-Host '没有处于 device 状态的设备或模拟器，跳过仪器测试。' -ForegroundColor Yellow
    Write-Host '可先启动模拟器：emulator -avd <AVD 名称>' -ForegroundColor Yellow
    exit 0
}

Write-Host '== 3/3 设备端仪器测试（app/src/androidTest） ==' -ForegroundColor Cyan
& .\gradlew.bat :app:connectedDebugAndroidTest @gradleArgs
if ($LASTEXITCODE -ne 0) {
    Write-Host '仪器测试失败' -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host '仪器测试通过。报告：app/build/reports/androidTests/connected/index.html' -ForegroundColor Green
