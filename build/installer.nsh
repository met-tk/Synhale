; =====================================================================
; Synhale NSIS installer/uninstaller enhancements (electron-builder include)
;
; Design goals (v1.2.0 rewrite):
;   1. Robust app shutdown — modeled after the Jot setup wizard's "never
;      block the install" philosophy:
;        detect (exact snapshot match) -> graceful taskkill -> poll ->
;        force kill -> confirm. Silent mode never blocks automation.
;   2. No nsProcess plugin, no cmd pipelines. Both are broken on some
;      Windows 10 builds (verified on 26100):
;        - nsProcess 3.4.1 returns error code 6 for every query,
;          which made the old macro mis-detect "app running" and pop
;          "Synhale cannot be closed" even when nothing was running.
;        - nsExec::Exec with a cmd.exe pipe returns 255 (electron-builder's
;          stock FIND_PROCESS has the same defect here).
;      Detection instead uses a pure-Win32 Toolhelp32 snapshot via
;      System::Call (no plugins, no child processes, no window flash),
;      and closing uses plain `taskkill /IM` (single command, no pipe —
;      verified working through nsExec).
;   3. Zero hardcoded paths / versions. Update detection and old-version
;      uninstall are handled entirely by electron-builder itself: it reads
;      the previous InstallLocation from the registry and silently runs the
;      old uninstaller with --updated, preserving user data. Nothing to do
;      in customInit.
;   4. Tolerant update path: the legacy 1.0.0 uninstaller has a known
;      silent-mode defect (returns exit code 2). customUnInstallCheck keeps
;      the install going even when the old uninstaller reports failure —
;      files are overwritten in place either way.
;
; Scope: installed by the per-user NSIS target defined in package.json
; ("build.nsis", assisted installer, allowToChangeInstallationDirectory).
; =====================================================================
!include "LogicLib.nsh"

; ---------------------------------------------------------------------
; Synhale_FindApp — exact, case-insensitive process-name detection via a
; Toolhelp32 snapshot. No plugins, no child processes.
; Implemented as a function (not a macro) so its loop labels are declared
; exactly once — customCheckAppRunning polls it repeatedly.
; In:  $R8 = exe name to look for
; Out: $R9 = 0  process is running
;      $R9 = 1  process is not running
; Uses $R0 (snapshot handle), $R1 (PROCESSENTRY32 buffer), $R4 (loop rc),
;      $R5/$R6 (name copies).
; ---------------------------------------------------------------------
; Only one variant is defined per makensis pass (BUILD_UNINSTALLER is set
; only when electron-builder compiles the standalone uninstaller); defining
; both would trip makensis warning 6010 "function not referenced", which
; electron-builder's -WX promotes to a build error.
;
; Wide (W) APIs are mandatory: electron-builder compiles with x86-unicode,
; where System::Call marshals 't' strings as UTF-16. The ANSI variants
; (Process32First/lstrcmpiA) worked in an ANSI test build but never matched
; in the unicode installer, so detection always reported "not running" and
; the app was never closed (verified: t19 minimal unicode test — explorer
; found, nonexistent not found, case-insensitive).
; PROCESSENTRY32W: 9 dwords (36 bytes) then WCHAR szExeFile[260] @ offset 36;
; &t260 reads 260 TCHARs = 520 bytes, exactly the field size.
!ifdef BUILD_UNINSTALLER
Function un.SynhaleFindApp
  StrCpy $R9 1
  System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p .r0'
  StrCmp $0 0 synhale_un_find_done
  System::Alloc 556
  Pop $1
  System::Call '*$1(i 556)'
  System::Call 'kernel32::Process32FirstW(p r0, p r1) i .r4'
  synhale_un_scan:
    StrCmp $4 0 synhale_un_scan_end
    System::Call '*$1(i, i, i, i, i, i, i, i, i, &t260 .r5)'
    StrCpy $R5 $5
    System::Call 'kernel32::lstrcmpiW(t R5, t R8) i .r6'
    StrCmp $6 0 synhale_un_found
    System::Call 'kernel32::Process32NextW(p r0, p r1) i .r4'
    Goto synhale_un_scan
  synhale_un_found:
    StrCpy $R9 0
  synhale_un_scan_end:
  System::Free $1
  System::Call 'kernel32::CloseHandle(p r0)'
  synhale_un_find_done:
FunctionEnd
!else
Function SynhaleFindApp
  StrCpy $R9 1
  System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p .r0'
  StrCmp $0 0 synhale_find_done
  System::Alloc 556
  Pop $1
  System::Call '*$1(i 556)'
  System::Call 'kernel32::Process32FirstW(p r0, p r1) i .r4'
  synhale_scan:
    StrCmp $4 0 synhale_scan_end
    System::Call '*$1(i, i, i, i, i, i, i, i, i, &t260 .r5)'
    StrCpy $R5 $5
    System::Call 'kernel32::lstrcmpiW(t R5, t R8) i .r6'
    StrCmp $6 0 synhale_found
    System::Call 'kernel32::Process32NextW(p r0, p r1) i .r4'
    Goto synhale_scan
  synhale_found:
    StrCpy $R9 0
  synhale_scan_end:
  System::Free $1
  System::Call 'kernel32::CloseHandle(p r0)'
  synhale_find_done:
FunctionEnd
!endif

!macro Synhale_FindApp
  StrCpy $R8 "${APP_EXECUTABLE_FILENAME}"
  !ifdef BUILD_UNINSTALLER
    Call un.SynhaleFindApp
  !else
    Call SynhaleFindApp
  !endif
!macroend

; ---------------------------------------------------------------------
; Synhale_KillApp — close the app via taskkill (single command, no pipe).
; _FORCE: 0 = graceful (WM_CLOSE), 1 = force (/F).
; Uses $R0 (nsExec rc).
; ---------------------------------------------------------------------
!macro Synhale_KillApp _FORCE
  ${If} ${_FORCE} == 1
    nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"`
    Pop $R0
  ${Else}
    nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}"`
    Pop $R0
  ${EndIf}
!macroend

; ---------------------------------------------------------------------
; Close a running Synhale process tree (single attempt).
; Out: $R9 = 0  closed / closing
;      $R9 = 1  was not running
;      $R9 = 2  could not be closed
; $R8 = poll counter.
; ---------------------------------------------------------------------
!macro Synhale_CloseApp
  !insertmacro Synhale_FindApp
  ${If} $R9 != 0
    ; Not running — nothing to do.
    Goto synhale_close_done
  ${EndIf}

  ; 1) Graceful close: taskkill without /F sends WM_CLOSE to windowed
  ;    processes, letting the app save session state. nsExec runs hidden.
  !insertmacro Synhale_KillApp 0
  Sleep 300

  ; 2) Poll up to ~6s: Electron's GPU/renderer children exit with delay.
  StrCpy $R8 0
  synhale_poll:
    !insertmacro Synhale_FindApp
    ${If} $R9 != 0
      Goto synhale_close_done
    ${EndIf}
    IntCmp $R8 7 synhale_poll_force synhale_poll_force synhale_poll_more
    synhale_poll_more:
      Sleep 800
      IntOp $R8 $R8 + 1
      Goto synhale_poll

  ; 3) Still alive -> force kill, then confirm for up to ~3s.
  synhale_poll_force:
    !insertmacro Synhale_KillApp 1
    StrCpy $R8 0
    synhale_confirm:
      !insertmacro Synhale_FindApp
      ${If} $R9 != 0
        Goto synhale_close_done
      ${EndIf}
      IntCmp $R8 3 synhale_confirm_fail synhale_confirm_fail synhale_confirm_more
      synhale_confirm_more:
        Sleep 800
        IntOp $R8 $R8 + 1
        Goto synhale_confirm

    synhale_confirm_fail:
      StrCpy $R9 2

  synhale_close_done:
!macroend

; ---------------------------------------------------------------------
; Replaces electron-builder's built-in CHECK_APP_RUNNING (shared by the
; installer and the uninstaller).
; ---------------------------------------------------------------------
!macro customCheckAppRunning
  synhale_ensure:
    !insertmacro Synhale_CloseApp

    ${If} $R9 == 2
      ${If} ${Silent}
        ; Silent mode (e.g. uninstaller invoked with /S by the installer):
        ; never block automation — one more force-kill, then continue.
        !insertmacro Synhale_KillApp 1
        Sleep 500
      ${Else}
        MessageBox MB_RETRYCANCEL|MB_ICONSTOP "Synhale 无法自动关闭（可能正以更高权限运行）。$\r$\n$\r$\n点击“重试”将再次尝试自动关闭；点击“取消”退出。" /SD IDRETRY IDRETRY synhale_ensure IDCANCEL synhale_cancel
        Goto synhale_ensure
      ${EndIf}
    ${EndIf}
    Goto synhale_done
  synhale_cancel:
    Quit
  synhale_done:
!macroend

; ---------------------------------------------------------------------
; Install/update init: intentionally empty.
;
; electron-builder already:
;   - detects a previous installation via the registry
;     (Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}),
;   - pre-fills the install directory from the recorded InstallLocation
;     (works for custom install paths, not just the default per-user dir),
;   - runs the old uninstaller silently with --updated / KEEP_APP_DATA so
;     user data (settings, breath sessions, presets) is preserved.
; The previous hand-rolled update-mode detection here hardcoded the default
; install path and the version string, breaking whenever either changed.
; ---------------------------------------------------------------------
!macro customInit
!macroend

; ---------------------------------------------------------------------
; Tolerant handling of "old uninstaller failed": don't pop a dialog and
; don't abort — the new files overwrite the old ones in place anyway.
; Kept for the known 1.0.0 uninstaller silent-mode defect (exit code 2).
; ---------------------------------------------------------------------
!macro customUnInstallCheck
  ClearErrors
!macroend

!macro customUnInstallCheckCurrentUser
  ClearErrors
!macroend
