#!/usr/bin/env pwsh
# Kiểm tra nhanh API admin: đăng nhập, bảng điều khiển, danh sách người dùng.
# Cách dùng:  ./test-login.ps1 [-ApiUrl http://localhost:3000] [-Username admin]
# Mật khẩu được hỏi khi chạy (hoặc đọc từ $env:ADMIN_PASSWORD); không bao giờ lưu trong file này hay in ra.
param(
    [string]$ApiUrl = "http://localhost:3000",
    [string]$Username = "admin"
)

Write-Host "=== Admin API smoke test ===" -ForegroundColor Cyan

# 1. Backend truy cập được (bất kỳ phản hồi HTTP nào, kể cả 401/404, nghĩa là đang chạy)
Write-Host "1. Backend connection..." -ForegroundColor Yellow
try {
    Invoke-WebRequest -Uri "$ApiUrl/api/auth/me" -UseBasicParsing -ErrorAction Stop | Out-Null
    Write-Host "   Backend is running" -ForegroundColor Green
} catch {
    if ($_.Exception.Response) {
        Write-Host "   Backend is running" -ForegroundColor Green
    } else {
        Write-Host "   Backend not reachable at $ApiUrl (start it with: npm run start:dev)" -ForegroundColor Red
        exit 1
    }
}

# 2. Đăng nhập admin
$password = $env:ADMIN_PASSWORD
if (-not $password) {
    $secure = Read-Host "Admin password for '$Username'" -AsSecureString
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}
Write-Host "2. Admin login..." -ForegroundColor Yellow
try {
    $body = @{ username = $Username; password = $password } | ConvertTo-Json
    $login = Invoke-RestMethod -Uri "$ApiUrl/api/admin/login" -Method POST -ContentType "application/json" -Body $body -ErrorAction Stop
    $headers = @{ Authorization = "Bearer $($login.access_token)" }
    Write-Host "   Login successful" -ForegroundColor Green
} catch {
    Write-Host "   Login failed: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    $password = $null
}

# 3. Bảng điều khiển
Write-Host "3. Dashboard..." -ForegroundColor Yellow
try {
    $stats = Invoke-RestMethod -Uri "$ApiUrl/api/admin/dashboard" -Headers $headers -ErrorAction Stop
    Write-Host ($stats | ConvertTo-Json)
} catch {
    Write-Host "   Dashboard request failed: $($_.Exception.Message)" -ForegroundColor Red
}

# 4. Người dùng
Write-Host "4. Users list..." -ForegroundColor Yellow
try {
    $users = Invoke-RestMethod -Uri "$ApiUrl/api/admin/users" -Headers $headers -ErrorAction Stop
    Write-Host "   Users: $(@($users).Count)" -ForegroundColor Green
} catch {
    Write-Host "   Users request failed: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host ""
Write-Host "Done. Admin UI: http://localhost:5173/admin/login" -ForegroundColor Cyan
