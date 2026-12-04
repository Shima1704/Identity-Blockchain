<#
.SYNOPSIS
  Chạy dịch vụ AI VNChain trên máy này và mở nó ra internet qua
  Cloudflare quick tunnel, để backend trên Railway gọi được.

.DESCRIPTION
  1. Kiểm tra ai-services\.env có AI_SERVICE_API_KEY (cùng giá trị với trên Railway).
  2. Khởi động dịch vụ AI với REQUIRE_API_KEY=1 (mọi request không có khoá đều bị từ chối).
  3. Mở tunnel https://<ngẫu nhiên>.trycloudflare.com -> http://localhost:<Port>.
  4. Kiểm tra địa chỉ công khai (health OK, request không có khoá bị từ chối), copy nó vào clipboard.
  5. Giữ máy không ngủ cho đến khi bạn bấm Ctrl+C, rồi tắt cả hai tiến trình.

  Địa chỉ tunnel đổi mỗi lần chạy: dán nó vào Railway -> backend -> Variables -> AI_SERVICE_URL.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-ai-public.ps1
#>
param(
  [string]$Cloudflared = "C:\Blockchain\tools\cloudflared.exe",
  [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$root   = Split-Path -Parent $PSScriptRoot
$ai     = Join-Path $root "ai-services"
$python = Join-Path $ai "venv\Scripts\python.exe"
$envFile = Join-Path $ai ".env"
$logDir = Join-Path $env:TEMP "vnchain-ai"
New-Item -ItemType Directory -Force $logDir | Out-Null

function Fail($msg) { Write-Host "`n[LOI] $msg`n" -ForegroundColor Red; exit 1 }

# ── 1. Kiểm tra ───────────────────────────────────────────────────────────
if (-not (Test-Path $Cloudflared)) { Fail "Khong tim thay cloudflared tai $Cloudflared" }
if (-not (Test-Path $python))      { Fail "Khong tim thay Python venv tai $python" }
if (-not (Test-Path $envFile))     { Fail "Chua co ai-services\.env. Tao file va dien AI_SERVICE_API_KEY." }
$key = (Get-Content $envFile | Where-Object { $_ -match '^\s*AI_SERVICE_API_KEY\s*=' } | Select-Object -First 1) -replace '^\s*AI_SERVICE_API_KEY\s*=\s*', ''
$key = "$key".Trim().Trim('"')
if ($key.Length -lt 16) { Fail "AI_SERVICE_API_KEY trong ai-services\.env trong hoac ngan hon 16 ky tu (phai giong gia tri tren Railway)." }
try { Invoke-RestMethod "http://localhost:$Port/health" -TimeoutSec 2 | Out-Null; Fail "Cong $Port dang co dich vu khac chay. Tat no truoc (vd. AI service dang chay o che do dev)." } catch [System.Net.WebException] { }

# Giữ máy không ngủ trong lúc script chạy (tự huỷ khi thoát).
Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[Win32.Power]::SetThreadExecutionState([uint32]"0x80000001") | Out-Null   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED

$aiProc = $null; $cfProc = $null
try {
  # ── 2. Dịch vụ AI ─────────────────────────────────────────────────────
  # Một bản khác của script này (hoặc của dịch vụ AI) đang giữ cổng: bản mới không
  # khởi động được và mọi bước kiểm tra sẽ gặp bản cũ.
  $busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($busy) {
    $owner = (Get-Process -Id ($busy | Select-Object -First 1).OwningProcess -ErrorAction SilentlyContinue).ProcessName
    Fail ("Cong $Port dang duoc dung (tien trinh: $owner) - AI service co the dang chay o cua so khac.`n" +
          "      Dong cua so do (Ctrl+C) hoac tat tien trinh nay roi chay lai script.")
  }
  Write-Host "Dang khoi dong AI service (lan dau mat 20-60 giay de nap model)..." -ForegroundColor Cyan
  $env:REQUIRE_API_KEY = "1"
  $env:SERVER_PORT = "$Port"
  $env:PORT = "$Port"
  $aiProc = Start-Process -FilePath $python -ArgumentList "main.py" -WorkingDirectory $ai -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logDir "ai.out.log") -RedirectStandardError (Join-Path $logDir "ai.err.log")
  $ready = $false
  for ($i = 0; $i -lt 90 -and -not $aiProc.HasExited; $i++) {
    try { if ((Invoke-RestMethod "http://localhost:$Port/health" -TimeoutSec 3).status -eq "ok") { $ready = $true; break } } catch { }
    Start-Sleep 2
  }
  if (-not $ready) { Fail "AI service khong khoi dong duoc. Xem log: $logDir\ai.err.log" }
  Write-Host "AI service san sang tai http://localhost:$Port" -ForegroundColor Green

  # ── 3. Tunnel ──────────────────────────────────────────────────────────
  Write-Host "Dang mo Cloudflare Tunnel..." -ForegroundColor Cyan
  $cfLog = Join-Path $logDir "cloudflared.log"
  $url = $null
  # Cloudflare đôi khi trả 429 (quá nhiều quick tunnel): thử lại vài lần.
  for ($attempt = 1; $attempt -le 5 -and -not $url; $attempt++) {
    Remove-Item $cfLog -ErrorAction SilentlyContinue
    $cfProc = Start-Process -FilePath $Cloudflared -ArgumentList "tunnel","--no-autoupdate","--url","http://localhost:$Port" `
      -PassThru -WindowStyle Hidden -RedirectStandardError $cfLog -RedirectStandardOutput (Join-Path $logDir "cloudflared.out.log")
    for ($i = 0; $i -lt 40 -and -not $url -and -not $cfProc.HasExited; $i++) {
      Start-Sleep 1
      if (Test-Path $cfLog) {
        $m = Select-String -Path $cfLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
        if ($m) { $url = $m.Matches[0].Value }
      }
    }
    if (-not $url) {
      if (-not $cfProc.HasExited) { Stop-Process -Id $cfProc.Id -Force -ErrorAction SilentlyContinue }
      Write-Host "  Lan $attempt chua mo duoc tunnel, thu lai sau 20 giay..." -ForegroundColor DarkYellow
      Start-Sleep 20
    }
  }
  if (-not $url) { Fail "Khong lay duoc dia chi tunnel sau 5 lan thu. Xem log: $cfLog" }

  # ── 4. Kiểm tra từ phía internet ───────────────────────────────────────
  # Tên quick tunnel mới cần 10-60 giây mới có trong DNS. Hỏi Windows quá sớm thì nó
  # nhớ "không tìm thấy" trong vài phút, nên trước hết chờ tới khi DNS công cộng biết tên đó.
  Write-Host "Dang cho dia chi tunnel co hieu luc (10-60 giay)..." -ForegroundColor Cyan
  $tunnelHost = ([uri]$url).Host
  for ($i = 0; $i -lt 45; $i++) {
    $rec = Resolve-DnsName $tunnelHost -Server 1.1.1.1 -DnsOnly -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress }
    if ($rec) { break }
    Start-Sleep 2
  }
  try { Clear-DnsClientCache -ErrorAction SilentlyContinue } catch { }
  $ok = $false
  for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
    try { $ok = (Invoke-RestMethod "$url/health" -TimeoutSec 10).status -eq "ok" } catch { Start-Sleep 3 }
  }
  if (-not $ok) {
    # Bản thân tunnel đã chạy; chỉ máy này chưa thấy nó. Railway phân giải tên
    # bằng DNS riêng, nên tiếp tục chạy thay vì tắt hết.
    Write-Host "  Canh bao: may nay chua mo duoc $url/health (DNS cham), nhung tunnel van chay." -ForegroundColor DarkYellow
    Write-Host "  Van dan dia chi vao Railway; thu mo lai link sau 1-2 phut." -ForegroundColor DarkYellow
  }
  $refused = $false
  try { Invoke-WebRequest "$url/api/face/detect" -Method Post -TimeoutSec 15 -UseBasicParsing | Out-Null }
  catch { $refused = $_.Exception.Response.StatusCode.value__ -in 401, 422, 503 }

  Set-Clipboard -Value $url
  Write-Host ""
  Write-Host "==================================================================" -ForegroundColor Green
  Write-Host " AI service dang chay cong khai tai:" -ForegroundColor Green
  Write-Host "   $url" -ForegroundColor Yellow
  Write-Host " (da copy vao clipboard)" -ForegroundColor Green
  Write-Host ""
  Write-Host " Dan vao Railway -> backend -> Variables -> AI_SERVICE_URL"
  Write-Host " Kiem tra: health $(if ($ok) { 'OK' } else { 'chua xac nhan duoc' }); goi khong co khoa bi tu choi: $refused"
  Write-Host " Giu cua so nay mo. Nhan Ctrl+C de tat AI service va tunnel."
  Write-Host "==================================================================" -ForegroundColor Green

  while (-not $aiProc.HasExited -and -not $cfProc.HasExited) { Start-Sleep 5 }
  if ($aiProc.HasExited) { Write-Host "AI service da dung. Xem log: $logDir\ai.err.log" -ForegroundColor Red }
  if ($cfProc.HasExited) { Write-Host "Tunnel da dung. Xem log: $cfLog" -ForegroundColor Red }
}
finally {
  foreach ($p in @($cfProc, $aiProc)) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }
  [Win32.Power]::SetThreadExecutionState([uint32]"0x80000000") | Out-Null
  Write-Host "Da tat AI service va tunnel."
}
