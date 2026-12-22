@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title سبورة — التشغيل والتجهيز التلقائي

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"
cd /d "%APP_DIR%"

echo.
echo ============================================================
echo    سبورة — استوديو فيديوهات السبورة البيضاء العربية
echo    تشغيل وتجهيز تلقائي بالكامل على 127.0.0.1:3000
echo ============================================================
echo.

:: 0. إذا كانت الأداة تعمل بالفعل، افتح المتصفح فقط دون خطأ تكرار المنفذ
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 (
    echo [تم] سبورة تعمل بالفعل — جارٍ فتح المتصفح...
    start "" "http://127.0.0.1:3000"
    goto :EOF
)

:: 1. البحث عن Node.js أو تثبيته تلقائياً عبر winget
call :FIND_NODE
if not defined NODE_BIN (
    echo [تجهيز] لم يتم العثور على Node.js — جارٍ التثبيت التلقائي عبر winget...
    where winget >nul 2>nul
    if not errorlevel 1 (
        winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements
        call :FIND_NODE
    )
)
if not defined NODE_BIN (
    echo [خطأ] لم نتمكن من العثور على Node.js أو تثبيته تلقائياً.
    echo نزّل Node.js LTS من https://nodejs.org ثم أعد تشغيل run.bat.
    goto :ERROR_HOLD
)
echo [جاهز] Node.js: "%NODE_BIN%"
for %%D in ("%NODE_BIN%") do set "PATH=%%~dpD;%PATH%"

:: 2. البحث عن Python حقيقي (مع تجاهل اختصار Microsoft Store الوهمي) أو تثبيته تلقائياً
call :FIND_PYTHON
if not defined PY_BIN (
    echo [تجهيز] لم يتم العثور على Python — جارٍ التثبيت التلقائي عبر winget...
    where winget >nul 2>nul
    if not errorlevel 1 (
        winget install --id Python.Python.3.12 -e --source winget --accept-package-agreements --accept-source-agreements
        call :FIND_PYTHON
    )
)
if defined PY_BIN (
    echo [جاهز] Python: "%PY_BIN%"
) else (
    echo [تنبيه] لم يُثبّت Python تلقائياً. يمكنك الضغط على "تثبيت تلقائي" من داخل الأداة لاحقاً.
)

:: 3. تثبيت مكتبات Node للمشروع عند أول تشغيل فقط
if not exist "%APP_DIR%\node_modules\express" (
    echo.
    echo [1/5] جارٍ تثبيت مكتبات الواجهة والخادم (npm install)...
    call npm.cmd install
    if errorlevel 1 (
        echo [خطأ] فشل تثبيت مكتبات Node. تأكد من الاتصال بالإنترنت ثم أعد التشغيل.
        goto :ERROR_HOLD
    )
)

:: 4. إنشاء بيئة .venv معزولة وتثبيت مكتبات Python المطلوبة تلقائياً
if defined PY_BIN (
    if not exist "%APP_DIR%\.venv\Scripts\python.exe" (
        echo.
        echo [2/5] جارٍ إنشاء بيئة Python محلية معزولة (.venv)...
        "%PY_BIN%" -m venv "%APP_DIR%\.venv"
    )
    if exist "%APP_DIR%\.venv\Scripts\python.exe" (
        set "PY_BIN=%APP_DIR%\.venv\Scripts\python.exe"
    )
    "%PY_BIN%" -c "import PIL, arabic_reshaper, bidi" >nul 2>nul
    if errorlevel 1 (
        echo [2/5] جارٍ تثبيت مكتبات Python (Pillow, arabic-reshaper, python-bidi)...
        "%PY_BIN%" -m pip install --disable-pip-version-check -r "%APP_DIR%\requirements.txt"
    )
)

:: 5. البحث عن FFmpeg/FFprobe أو تثبيتهما تلقائياً (winget أو نسخة محمولة داخل tools\ffmpeg)
call :FIND_FFMPEG
if not defined FFMPEG_BIN (
    echo.
    echo [3/5] لم يتم العثور على FFmpeg — جارٍ التجهيز التلقائي...
    where winget >nul 2>nul
    if not errorlevel 1 (
        winget install --id Gyan.FFmpeg -e --source winget --accept-package-agreements --accept-source-agreements
        call :FIND_FFMPEG
    )
)
if not defined FFMPEG_BIN (
    echo [3/5] جارٍ تنزيل نسخة FFmpeg المحمولة داخل tools\ffmpeg...
    if not exist "%APP_DIR%\tools\ffmpeg" mkdir "%APP_DIR%\tools\ffmpeg"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $zip = Join-Path $env:APP_DIR 'tools\ffmpeg-tmp.zip'; $dest = Join-Path $env:APP_DIR 'tools\ffmpeg'; Invoke-WebRequest -UseBasicParsing -Uri 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $zip; Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force; Remove-Item -LiteralPath $zip -Force } catch { Write-Host $_.Exception.Message; exit 1 }"
    call :FIND_FFMPEG
)
if defined FFMPEG_BIN (
    echo [جاهز] FFmpeg: "%FFMPEG_BIN%"
) else (
    echo [تنبيه] تعذّر تنزيل FFmpeg حالياً. يمكنك الضغط على "تثبيت تلقائي" من داخل الأداة لاحقاً.
)

:: 6. تنزيل خط Tajawal-Bold.ttf تلقائياً إذا لم يكن موجوداً (لا يستبدل خط المستخدم أبداً)
if not exist "%APP_DIR%\whiteboard-animation\scripts\fonts" mkdir "%APP_DIR%\whiteboard-animation\scripts\fonts"
if not exist "%APP_DIR%\whiteboard-animation\scripts\fonts\Tajawal-Bold.ttf" (
    echo.
    echo [4/5] جارٍ تحميل خط Tajawal-Bold.ttf الرسمي...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $out = Join-Path $env:APP_DIR 'whiteboard-animation\scripts\fonts\Tajawal-Bold.ttf'; Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/google/fonts/main/ofl/tajawal/Tajawal-Bold.ttf' -OutFile $out } catch { exit 1 }"
    if exist "%APP_DIR%\whiteboard-animation\scripts\fonts\Tajawal-Bold.ttf" (
        echo [جاهز] تم تحميل خط Tajawal-Bold.ttf بنجاح.
    ) else (
        echo [تنبيه] تعذّر تحميل الخط حالياً — يمكنك الضغط على "تثبيت تلقائي" من داخل الأداة أو وضعه يدوياً.
    )
)

:: 7. توليد أيقونة سبورة واختصار سطح المكتب
if defined PY_BIN if not exist "%APP_DIR%\assets\sabboura.ico" (
    "%PY_BIN%" "%APP_DIR%\scripts\generate-icon.py" >nul 2>nul
)
if not exist "%USERPROFILE%\Desktop\سبورة.lnk" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%\scripts\create-shortcut.ps1" -AppDir "%APP_DIR%" >nul 2>nul
)

:: 8. بناء الواجهة والخادم إن لم تكن نسخة التشغيل جاهزة
if not exist "%APP_DIR%\dist\index.html" (
    echo.
    echo [5/5] جارٍ بناء نسخة التشغيل...
    call npm.cmd run build
    if errorlevel 1 (
        echo [خطأ] فشل بناء الواجهة. راجع الرسائل بالأعلى.
        goto :ERROR_HOLD
    )
)
if not exist "%APP_DIR%\dist-server\server.js" (
    echo.
    echo [5/5] جارٍ بناء خادم سبورة...
    call npm.cmd run build
    if errorlevel 1 (
        echo [خطأ] فشل بناء الخادم. راجع الرسائل بالأعلى.
        goto :ERROR_HOLD
    )
)

:: 9. التشغيل وفتح المتصفح تلقائياً
echo.
echo ============================================================
echo    جارٍ تشغيل سبورة على http://127.0.0.1:3000
echo    لا تغلق هذه النافذة أثناء استخدام الأداة.
echo ============================================================
echo.
set "NODE_ENV=production"
set "PORT=3000"

start "" /b powershell -NoProfile -Command "for ($i=0; $i -lt 45; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { Start-Process 'http://127.0.0.1:3000'; break } } catch {} Start-Sleep -Milliseconds 500 }"

"%NODE_BIN%" "%APP_DIR%\dist-server\server.js"
if errorlevel 1 (
    echo.
    echo [خطأ] توقف خادم سبورة بشكل غير متوقع. راجع الرسائل بالأعلى.
    goto :ERROR_HOLD
)
goto :EOF

:FIND_NODE
set "NODE_BIN="
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_BIN set "NODE_BIN=%%I"
if not defined NODE_BIN if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_BIN=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_BIN if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_BIN=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_BIN if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_BIN=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_BIN if exist "C:\ProgramData\chocolatey\bin\node.exe" set "NODE_BIN=C:\ProgramData\chocolatey\bin\node.exe"
if not defined NODE_BIN if exist "%USERPROFILE%\scoop\shims\node.exe" set "NODE_BIN=%USERPROFILE%\scoop\shims\node.exe"
goto :EOF

:FIND_PYTHON
set "PY_BIN="
call :TRY_PY "%APP_DIR%\.venv\Scripts\python.exe"
if defined PY_BIN goto :EOF
for /f "delims=" %%I in ('py -3 -c "import sys; print(sys.executable)" 2^>nul') do call :TRY_PY "%%I"
if defined PY_BIN goto :EOF
for /f "delims=" %%I in ('where python 2^>nul') do call :TRY_PY "%%I"
if defined PY_BIN goto :EOF
for %%P in (
    "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
    "C:\Python313\python.exe"
    "C:\Python312\python.exe"
    "C:\Python311\python.exe"
    "C:\Python310\python.exe"
    "%USERPROFILE%\anaconda3\python.exe"
    "%USERPROFILE%\miniconda3\python.exe"
    "%USERPROFILE%\scoop\apps\python\current\python.exe"
) do call :TRY_PY %%P
goto :EOF

:TRY_PY
if defined PY_BIN goto :EOF
if not exist %1 goto :EOF
echo %~1 | findstr /I "WindowsApps" >nul && goto :EOF
"%~1" -c "import sys; assert sys.version_info >= (3, 9)" >nul 2>nul
if not errorlevel 1 set "PY_BIN=%~1"
goto :EOF

:FIND_FFMPEG
set "FFMPEG_BIN="
for /f "delims=" %%I in ('where ffmpeg 2^>nul') do if not defined FFMPEG_BIN set "FFMPEG_BIN=%%I"
if not defined FFMPEG_BIN if exist "C:\ffmpeg\bin\ffmpeg.exe" set "FFMPEG_BIN=C:\ffmpeg\bin\ffmpeg.exe"
if not defined FFMPEG_BIN if exist "C:\tools\ffmpeg\bin\ffmpeg.exe" set "FFMPEG_BIN=C:\tools\ffmpeg\bin\ffmpeg.exe"
if not defined FFMPEG_BIN if exist "%ProgramFiles%\ffmpeg\bin\ffmpeg.exe" set "FFMPEG_BIN=%ProgramFiles%\ffmpeg\bin\ffmpeg.exe"
if not defined FFMPEG_BIN if exist "C:\ProgramData\chocolatey\bin\ffmpeg.exe" set "FFMPEG_BIN=C:\ProgramData\chocolatey\bin\ffmpeg.exe"
if not defined FFMPEG_BIN if exist "%USERPROFILE%\scoop\shims\ffmpeg.exe" set "FFMPEG_BIN=%USERPROFILE%\scoop\shims\ffmpeg.exe"
if not defined FFMPEG_BIN if exist "%APP_DIR%\tools\ffmpeg" (
    for /r "%APP_DIR%\tools\ffmpeg" %%F in (ffmpeg.exe) do if not defined FFMPEG_BIN set "FFMPEG_BIN=%%F"
)
if not defined FFMPEG_BIN if exist "%LOCALAPPDATA%\Microsoft\WinGet\Packages" (
    for /r "%LOCALAPPDATA%\Microsoft\WinGet\Packages" %%F in (ffmpeg.exe) do if not defined FFMPEG_BIN set "FFMPEG_BIN=%%F"
)
goto :EOF

:ERROR_HOLD
echo.
echo ------------------------------------------------------------
echo لم يتم إغلاق النافذة حتى تتمكن من قراءة رسالة الخطأ.
echo ------------------------------------------------------------
pause
exit /b 1
