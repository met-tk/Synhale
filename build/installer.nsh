; =====================================================================
; Synhale NSIS Installer / Uninstaller Script (electron-builder include)
;
; v1.2.0 Architecture:
;   1. Smart Update Detection & Adaptive Wizard:
;      Detects existing installations (HKCU / HKLM registry + on-disk
;      binary verification to ignore orphaned uninstall entries). When an
;      existing installation is found, replaces the generic welcome screen
;      with a dedicated Update Wizard showing installed version, target
;      version, install path, and a 1-click "In-place Update" fast path
;      that preserves user data and skips redundant scope/directory pages.
;   2. Zero-False-Positive Process Detection & Shutdown:
;      Pure Win32 Toolhelp32 snapshot + QueryFullProcessImageNameW via
;      System::Call (zero nsProcess plugin, zero cmd.exe pipes). Excludes
;      the installer's own PID and executable path, uses WM_CLOSE via
;      taskkill.exe, and falls back to targeted /PID kill + Win32
;      TerminateProcess + WaitForSingleObject only for confirmed client PIDs.
;   3. Hardened Path Guards & Explicit File Removal:
;      Shared Synhale_IsSafeAppDir guard rejects empty paths, drive roots,
;      Windows/Program Files/AppData sensitive directories, and folders
;      missing Synhale markers. Both pre-clean and uninstaller delete only
;      an explicit list of known Synhale artifacts (zero wildcards).
;   4. Cross-Drive Uninstaller Fix:
;      Replaces atomicRMDir (which fails when $INSTDIR and $TEMP are on
;      different drives) with guarded explicit removal of Synhale artifacts.
; =====================================================================
!include "LogicLib.nsh"

!ifndef BUILD_UNINSTALLER
  Var /GLOBAL synhaleExistingFound
  Var /GLOBAL synhaleExistingDir
  Var /GLOBAL synhaleExistingVersion
  Var /GLOBAL synhaleExistingScope
  Var /GLOBAL synhaleUpgradeFastPath
  Var /GLOBAL synhaleRadioFastUpdate
  Var /GLOBAL synhaleRadioCustomInstall

  ; Override electron-builder's isUpdated so assistedInstaller skips the
  ; directory selection page automatically on the 1-click update path.
  !ifdef isUpdated
    !undef isUpdated
  !endif
  !macro _SynhaleIsUpdated _a _b _t _f
    ${StdUtils.TestParameter} $R9 "updated"
    StrCmp "$R9" "true" +3 0
    StrCmp "$synhaleUpgradeFastPath" "1" 0 +2
    StrCpy $R9 "true"
    StrCmp "$R9" "true" `${_t}` `${_f}`
  !macroend
  !define isUpdated `"" SynhaleIsUpdated ""`
!endif

; ---------------------------------------------------------------------
; Shared Path Guard & Explicit File Cleanup Macros
; ---------------------------------------------------------------------
!macro _SynhaleRejectIfMatch UNSAFE_LABEL CAND_PATH
  StrCpy $3 "${CAND_PATH}"
  System::Call 'kernel32::lstrcmpiW(w r2, w r3) i .r1'
  ${If} $1 == 0
    Goto ${UNSAFE_LABEL}
  ${EndIf}
!macroend

!macro Synhale_DeleteKnownFiles TARGET_DIR
  RMDir /r "${TARGET_DIR}\resources"
  RMDir /r "${TARGET_DIR}\locales"
  RMDir /r "${TARGET_DIR}\swiftshader"

  Delete "${TARGET_DIR}\${UNINSTALL_FILENAME}"
  Delete "${TARGET_DIR}\uninstallerIcon.ico"
  Delete "${TARGET_DIR}\chrome_100_percent.pak"
  Delete "${TARGET_DIR}\chrome_200_percent.pak"
  Delete "${TARGET_DIR}\resources.pak"
  Delete "${TARGET_DIR}\icudtl.dat"
  Delete "${TARGET_DIR}\snapshot_blob.bin"
  Delete "${TARGET_DIR}\v8_context_snapshot.bin"
  Delete "${TARGET_DIR}\d3dcompiler_47.dll"
  Delete "${TARGET_DIR}\dxcompiler.dll"
  Delete "${TARGET_DIR}\dxil.dll"
  Delete "${TARGET_DIR}\ffmpeg.dll"
  Delete "${TARGET_DIR}\vk_swiftshader.dll"
  Delete "${TARGET_DIR}\vk_swiftshader_icd.json"
  Delete "${TARGET_DIR}\vulkan-1.dll"
  Delete "${TARGET_DIR}\libEGL.dll"
  Delete "${TARGET_DIR}\libGLESv2.dll"
  Delete "${TARGET_DIR}\LICENSE.electron.txt"
  Delete "${TARGET_DIR}\LICENSES.chromium.html"
  Delete "${TARGET_DIR}\${APP_EXECUTABLE_FILENAME}"
!macroend

!macro Synhale_IsSafeAppDir DIR_INPUT OUT_IS_SAFE
  Push "${DIR_INPUT}"
  !ifdef BUILD_UNINSTALLER
    Call un.SynhaleIsSafeAppDir
  !else
    Call SynhaleIsSafeAppDir
  !endif
  Pop ${OUT_IS_SAFE}
!macroend

; ---------------------------------------------------------------------
; Shared Win32 Functions (Installer + Uninstaller)
; Macro generates either Synhale* or un.Synhale* functions depending on
; the current makensis compilation pass (installer vs uninstaller).
; ---------------------------------------------------------------------
!macro Synhale_DefineSharedFuncs UN_PREFIX ID_SUFFIX
  ; Stack In: target directory path.
  ; Stack Out: "1" if safe to clean Synhale artifacts, "0" otherwise.
  Function ${UN_PREFIX}SynhaleIsSafeAppDir
    Exch $0
    Push $1
    Push $2
    Push $3

    StrCpy $2 $0
    StrCpy $0 "0"

    ; Strip any trailing backslashes
    ${Do}
      StrLen $1 $2
      ${If} $1 == 0
        ${Break}
      ${EndIf}
      StrCpy $3 $2 1 -1
      ${If} $3 == "\"
        StrCpy $2 $2 -1
      ${Else}
        ${Break}
      ${EndIf}
    ${Loop}

    ; Reject empty paths and drive roots (e.g. "", "\", "C:", "C:\")
    StrLen $1 $2
    IntCmp $1 3 synhale_safe_done_${ID_SUFFIX} synhale_safe_done_${ID_SUFFIX} 0

    ; Reject Windows system, Program Files, and user profile/AppData directories
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$WINDIR"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$SYSDIR"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$PROGRAMFILES"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$PROGRAMFILES64"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$COMMONFILES"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$COMMONFILES64"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$APPDATA"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$LOCALAPPDATA"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$LOCALAPPDATA\Programs"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$TEMP"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$DESKTOP"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$DOCUMENTS"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$PROFILE"
    !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$APPDATA\${APP_FILENAME}"
    !ifdef APP_PRODUCT_FILENAME
      !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$APPDATA\${APP_PRODUCT_FILENAME}"
    !endif
    !ifdef APP_PACKAGE_NAME
      !insertmacro _SynhaleRejectIfMatch synhale_safe_done_${ID_SUFFIX} "$APPDATA\${APP_PACKAGE_NAME}"
    !endif

    ; Require at least one Synhale binary/uninstaller marker inside the target directory
    ${IfNot} ${FileExists} "$2\${APP_EXECUTABLE_FILENAME}"
    ${AndIfNot} ${FileExists} "$2\${UNINSTALL_FILENAME}"
      Goto synhale_safe_done_${ID_SUFFIX}
    ${EndIf}

    StrCpy $0 "1"

    synhale_safe_done_${ID_SUFFIX}:
      Pop $3
      Pop $2
      Pop $1
      Exch $0
  FunctionEnd

  ; Out: $R9 = matching running client PID, or 0 if not running.
  Function ${UN_PREFIX}SynhaleFindRunningPID
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    StrCpy $R9 0
    System::Call 'kernel32::GetCurrentProcessId() i .r3'
    System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p .r0'
    ${If} $0 == 0
    ${OrIf} $0 == -1
      Goto synhale_find_exit_${ID_SUFFIX}
    ${EndIf}

    ; PROCESSENTRY32W on x86: 9 DWORDs (36 bytes) + WCHAR szExeFile[260] (520 bytes) = 556 bytes
    System::Alloc 556
    Pop $1
    ${If} $1 == 0
      System::Call 'kernel32::CloseHandle(p r0)'
      Goto synhale_find_exit_${ID_SUFFIX}
    ${EndIf}
    System::Call '*$1(i 556)'
    System::Call 'kernel32::Process32FirstW(p r0, p r1) i .r4'

    synhale_find_loop_${ID_SUFFIX}:
      StrCmp $4 0 synhale_find_cleanup_${ID_SUFFIX}
      System::Call '*$1(i, i, i .r2, i, i, i, i, i, i, &w260 .r5)'

      ; Skip system idle/zero PID and our own installer/uninstaller PID
      ${If} $2 != 0
      ${AndIf} $2 != $3
        System::Call 'kernel32::lstrcmpiW(w r5, w "${APP_EXECUTABLE_FILENAME}") i .r6'
        ${If} $6 == 0
          ; PROCESS_QUERY_LIMITED_INFORMATION (0x1000) works across UIPI boundaries
          System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r2) p .r7'
          ${If} $7 != 0
            StrCpy $9 ""
            System::Call 'kernel32::QueryFullProcessImageNameW(p r7, i 0, w .r9, *i ${NSIS_MAX_STRLEN}) i .r4'
            System::Call 'kernel32::CloseHandle(p r7)'
            ${If} $4 != 0
              ; Ignore another instance of our own setup executable (e.g. if renamed to Synhale.exe during UAC elevation)
              StrCpy $8 "$EXEPATH"
              System::Call 'kernel32::lstrcmpiW(w r9, w r8) i .r6'
              ${If} $6 != 0
                StrCpy $R9 $2
                Goto synhale_find_cleanup_${ID_SUFFIX}
              ${EndIf}
            ${Else}
              StrCpy $R9 $2
              Goto synhale_find_cleanup_${ID_SUFFIX}
            ${EndIf}
          ${Else}
            ; OpenProcess(0x1000) failed for an exact executable name match (likely elevated client)
            StrCpy $R9 $2
            Goto synhale_find_cleanup_${ID_SUFFIX}
          ${EndIf}
        ${EndIf}
      ${EndIf}

      System::Call 'kernel32::Process32NextW(p r0, p r1) i .r4'
      Goto synhale_find_loop_${ID_SUFFIX}

    synhale_find_cleanup_${ID_SUFFIX}:
      System::Free $1
      System::Call 'kernel32::CloseHandle(p r0)'

    synhale_find_exit_${ID_SUFFIX}:
      Pop $9
      Pop $8
      Pop $7
      Pop $6
      Pop $5
      Pop $4
      Pop $3
      Pop $2
      Pop $1
      Pop $0
  FunctionEnd

  ; Ensures no Synhale client processes remain running. Preserves all registers.
  Function ${UN_PREFIX}SynhaleEnsureAppClosed
    Push $0
    Push $1
    Push $2
    Push $R9

    synhale_close_attempt_${ID_SUFFIX}:
      Call ${UN_PREFIX}SynhaleFindRunningPID
      ${If} $R9 == 0
        Goto synhale_close_done_${ID_SUFFIX}
      ${EndIf}

      ; Phase 1: Graceful shutdown via WM_CLOSE (excluding our own PID in case setup was renamed)
      System::Call 'kernel32::GetCurrentProcessId() i .r2'
      nsExec::Exec '"$SYSDIR\taskkill.exe" /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $2"'
      Pop $0

      StrCpy $1 0
      synhale_graceful_poll_${ID_SUFFIX}:
        Sleep 250
        Call ${UN_PREFIX}SynhaleFindRunningPID
        ${If} $R9 == 0
          Goto synhale_close_done_${ID_SUFFIX}
        ${EndIf}
        IntOp $1 $1 + 1
        IntCmp $1 10 synhale_force_kill_${ID_SUFFIX} synhale_graceful_poll_${ID_SUFFIX} synhale_force_kill_${ID_SUFFIX}

    synhale_force_kill_${ID_SUFFIX}:
      ; Phase 2: Targeted /PID tree termination + Win32 TerminateProcess fallback
      StrCpy $1 0
      synhale_native_kill_loop_${ID_SUFFIX}:
        Call ${UN_PREFIX}SynhaleFindRunningPID
        ${If} $R9 == 0
          Goto synhale_close_done_${ID_SUFFIX}
        ${EndIf}

        nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /PID $R9'
        Pop $0

        ; SYNCHRONIZE (0x00100000) | PROCESS_TERMINATE (0x00000001) = 0x00100001
        System::Call 'kernel32::OpenProcess(i 0x00100001, i 0, i R9) p .r2'
        ${If} $2 != 0
          System::Call 'kernel32::TerminateProcess(p r2, i 0) i .r0'
          ${If} $0 != 0
            System::Call 'kernel32::WaitForSingleObject(p r2, i 1500) i .r0'
            System::Call 'kernel32::CloseHandle(p r2)'
          ${Else}
            System::Call 'kernel32::CloseHandle(p r2)'
            Goto synhale_confirm_poll_${ID_SUFFIX}
          ${EndIf}
        ${ElseIf} $0 != 0
          ; Both taskkill /PID and OpenProcess failed (likely elevated target process)
          Goto synhale_confirm_poll_${ID_SUFFIX}
        ${EndIf}

        IntOp $1 $1 + 1
        IntCmp $1 16 synhale_confirm_poll_${ID_SUFFIX} synhale_native_kill_loop_${ID_SUFFIX} synhale_confirm_poll_${ID_SUFFIX}

    synhale_confirm_poll_${ID_SUFFIX}:
      StrCpy $1 0
      synhale_confirm_loop_${ID_SUFFIX}:
        Call ${UN_PREFIX}SynhaleFindRunningPID
        ${If} $R9 == 0
          Goto synhale_close_done_${ID_SUFFIX}
        ${EndIf}
        IntOp $1 $1 + 1
        IntCmp $1 8 synhale_still_running_${ID_SUFFIX} synhale_confirm_wait_${ID_SUFFIX} synhale_still_running_${ID_SUFFIX}
        synhale_confirm_wait_${ID_SUFFIX}:
          Sleep 250
          Goto synhale_confirm_loop_${ID_SUFFIX}

    synhale_still_running_${ID_SUFFIX}:
      ${If} ${Silent}
        Goto synhale_close_done_${ID_SUFFIX}
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONSTOP "检测到 ${PRODUCT_NAME} 正在运行且无法自动结束（可能正以管理员权限运行）。$\r$\n$\r$\n请关闭 ${PRODUCT_NAME} 后点击“重试”，或点击“取消”退出。" /SD IDCANCEL IDRETRY synhale_close_attempt_${ID_SUFFIX}
      Quit

    synhale_close_done_${ID_SUFFIX}:
      Pop $R9
      Pop $2
      Pop $1
      Pop $0
  FunctionEnd
!macroend

; ---------------------------------------------------------------------
; Replaces electron-builder's built-in CHECK_APP_RUNNING
; ---------------------------------------------------------------------
!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    Call un.SynhaleEnsureAppClosed
  !else
    Call SynhaleEnsureAppClosed
  !endif
!macroend

; ---------------------------------------------------------------------
; Installer Initialization: Verify Existing Installations on Disk
; ---------------------------------------------------------------------
!ifndef BUILD_UNINSTALLER
!macro customInit
  StrCpy $synhaleExistingFound "0"
  StrCpy $synhaleExistingDir ""
  StrCpy $synhaleExistingVersion ""
  StrCpy $synhaleExistingScope "CurrentUser"
  StrCpy $synhaleUpgradeFastPath "0"

  ; 1) Verify HKCU installation path really exists on disk (guard against orphaned registry keys)
  ${If} $hasPerUserInstallation == "1"
  ${AndIf} $perUserInstallationFolder != ""
    ${IfNot} ${FileExists} "$perUserInstallationFolder\${APP_EXECUTABLE_FILENAME}"
    ${AndIfNot} ${FileExists} "$perUserInstallationFolder\${UNINSTALL_FILENAME}"
      StrCpy $hasPerUserInstallation "0"
      StrCpy $perUserInstallationFolder ""
    ${EndIf}
  ${EndIf}

  ; 2) Verify HKLM installation path really exists on disk
  ${If} $hasPerMachineInstallation == "1"
  ${AndIf} $perMachineInstallationFolder != ""
    ${IfNot} ${FileExists} "$perMachineInstallationFolder\${APP_EXECUTABLE_FILENAME}"
    ${AndIfNot} ${FileExists} "$perMachineInstallationFolder\${UNINSTALL_FILENAME}"
      StrCpy $hasPerMachineInstallation "0"
      StrCpy $perMachineInstallationFolder ""
    ${EndIf}
  ${EndIf}

  ; 3) Fallback: detect default per-user directory if present even without registry entry
  ${If} $hasPerUserInstallation == "0"
  ${AndIf} $hasPerMachineInstallation == "0"
    ${If} ${FileExists} "$LOCALAPPDATA\Programs\${APP_FILENAME}\${APP_EXECUTABLE_FILENAME}"
      StrCpy $hasPerUserInstallation "1"
      StrCpy $perUserInstallationFolder "$LOCALAPPDATA\Programs\${APP_FILENAME}"
    ${EndIf}
  ${EndIf}

  ; 4) Resolve active existing installation target (respect /allusers or /currentuser overrides)
  ${If} $hasPerUserInstallation == "1"
  ${AndIf} $perUserInstallationFolder != ""
  ${AndIfNot} ${isForAllUsers}
    StrCpy $synhaleExistingFound "1"
    StrCpy $synhaleExistingDir "$perUserInstallationFolder"
    StrCpy $synhaleExistingScope "CurrentUser"
    ReadRegStr $synhaleExistingVersion HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    !insertmacro setInstallModePerUser
    StrCpy $INSTDIR "$synhaleExistingDir"
  ${ElseIf} $hasPerMachineInstallation == "1"
  ${AndIf} $perMachineInstallationFolder != ""
    StrCpy $synhaleExistingFound "1"
    StrCpy $synhaleExistingDir "$perMachineInstallationFolder"
    StrCpy $synhaleExistingScope "all"
    ReadRegStr $synhaleExistingVersion HKLM "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    !insertmacro setInstallModePerAllUsers
    StrCpy $INSTDIR "$synhaleExistingDir"
  ${Else}
    ; Fresh install or orphaned entries cleared: keep default per-user mode
    ${IfNot} ${isForAllUsers}
      !insertmacro setInstallModePerUser
    ${EndIf}
  ${EndIf}

  ${If} $synhaleExistingFound == "1"
    ${If} $synhaleExistingVersion == ""
      StrCpy $synhaleExistingVersion "已安装版本"
    ${EndIf}

    StrCpy $synhaleUpgradeFastPath "1"

    ; If user triggered UAC elevation from Custom Reinstall for a fresh machine-wide path, keep dir page visible
    ${If} ${UAC_IsInnerInstance}
    ${AndIf} $hasPerMachineInstallation != "1"
      StrCpy $synhaleUpgradeFastPath "0"
    ${EndIf}

    ; Respect explicit /D=<path> override from CLI
    !insertmacro GetDParameter $0
    ${If} $0 != ""
      StrCpy $INSTDIR "$0"
      ${If} $0 != $synhaleExistingDir
        StrCpy $synhaleUpgradeFastPath "0"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; ---------------------------------------------------------------------
; Adaptive Welcome & Update Mode Wizard Pages
; ---------------------------------------------------------------------
!macro customWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SynhaleWelcomePre
  !insertmacro MUI_PAGE_WELCOME
  Page custom SynhaleUpdatePageCreate SynhaleUpdatePageLeave
!macroend

!macro customInstallMode
  ${If} $synhaleExistingFound == "1"
  ${AndIf} $synhaleUpgradeFastPath == "1"
    ${If} $synhaleExistingScope == "all"
      StrCpy $isForceMachineInstall "1"
    ${Else}
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  ${EndIf}
!macroend
!endif

; ---------------------------------------------------------------------
; customHeader: Expanded after MUI2, multiUserUi & addLangs
; ---------------------------------------------------------------------
!macro customHeader
  !ifdef BUILD_UNINSTALLER
    !insertmacro Synhale_DefineSharedFuncs "un." "un"
  !else
    !insertmacro Synhale_DefineSharedFuncs "" "inst"

    Function SynhaleWelcomePre
      ${If} ${UAC_IsInnerInstance}
      ${OrIf} $synhaleExistingFound == "1"
        Abort
      ${EndIf}
    FunctionEnd

    Function SynhaleUpdateRadioChange
      Pop $0
      SendMessage $synhaleRadioFastUpdate ${BM_GETCHECK} 0 0 $0
      GetDlgItem $1 $HWNDPARENT 1
      ${If} $0 == ${BST_CHECKED}
        SendMessage $1 ${WM_SETTEXT} 0 "STR:立即更新(&U)"
      ${Else}
        SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^NextBtn)"
      ${EndIf}
    FunctionEnd

    Function SynhaleUpdatePageCreate
      ${If} ${UAC_IsInnerInstance}
      ${OrIf} $synhaleExistingFound != "1"
        Abort
      ${EndIf}

      SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:${PRODUCT_NAME} ${VERSION} 更新向导"

      ${If} $synhaleExistingVersion == "${VERSION}"
        !insertmacro MUI_HEADER_TEXT "修复或重新安装 ${PRODUCT_NAME}" "已检测到本机安装的 ${PRODUCT_NAME} (${VERSION})，可直接就地更新修复"
      ${Else}
        !insertmacro MUI_HEADER_TEXT "更新 ${PRODUCT_NAME}" "已检测到本机已安装版本，安装程序已自动切换为更新模式"
      ${EndIf}

      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}

      ; Disable Back button on the initial update page
      GetDlgItem $0 $HWNDPARENT 3
      EnableWindow $0 0

      ${NSD_CreateLabel} 0u 2u 300u 42u "当前已安装版本：${PRODUCT_NAME} $synhaleExistingVersion$\r$\n目标更新版本：  ${PRODUCT_NAME} ${VERSION}$\r$\n当前安装目录：  $synhaleExistingDir"
      Pop $0

      ${NSD_CreateRadioButton} 6u 50u 288u 16u "直接就地更新现有程序（推荐，保留原路径并一键完成升级）"
      Pop $synhaleRadioFastUpdate
      ${NSD_OnClick} $synhaleRadioFastUpdate SynhaleUpdateRadioChange

      ${NSD_CreateRadioButton} 6u 70u 288u 16u "自定义重新安装（更改用户安装范围或重新指定安装目录）"
      Pop $synhaleRadioCustomInstall
      ${NSD_OnClick} $synhaleRadioCustomInstall SynhaleUpdateRadioChange

      ${NSD_CreateLabel} 0u 98u 300u 36u "数据保留说明：更新过程仅替换程序核心文件，您保存的自定义音色预设、呼吸节律配置与会话数据（位于独立的用户数据目录）将被完整保留。"
      Pop $0

      GetDlgItem $1 $HWNDPARENT 1
      ${If} $synhaleUpgradeFastPath == "0"
        SendMessage $synhaleRadioCustomInstall ${BM_SETCHECK} ${BST_CHECKED} 0
        SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^NextBtn)"
      ${Else}
        SendMessage $synhaleRadioFastUpdate ${BM_SETCHECK} ${BST_CHECKED} 0
        SendMessage $1 ${WM_SETTEXT} 0 "STR:立即更新(&U)"
      ${EndIf}

      nsDialogs::Show
    FunctionEnd

    Function SynhaleUpdatePageLeave
      SendMessage $synhaleRadioFastUpdate ${BM_GETCHECK} 0 0 $0
      ${If} $0 == ${BST_CHECKED}
        StrCpy $synhaleUpgradeFastPath "1"
        ${If} $synhaleExistingDir != ""
          StrCpy $INSTDIR "$synhaleExistingDir"
        ${EndIf}
      ${Else}
        StrCpy $synhaleUpgradeFastPath "0"
        GetDlgItem $1 $HWNDPARENT 1
        SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^NextBtn)"
      ${EndIf}
    FunctionEnd

    ; Safely removes only known Synhale program files inside directory $0
    ; after passing the Synhale_IsSafeAppDir guard. Never touches %APPDATA%.
    Function SynhaleCleanKnownAppFiles
      Exch $0
      Push $1
      Push $2

      !insertmacro Synhale_IsSafeAppDir "$0" $1
      ${If} $1 != "1"
        Goto synhale_clean_done
      ${EndIf}

      ; Preserve current working directory outside $0 so $0 can be removed if migrated
      SetOutPath $TEMP
      !insertmacro Synhale_DeleteKnownFiles "$0"

      ; Check whether cleaning the target $INSTDIR (in-place update) or an obsolete path
      StrCpy $2 "$INSTDIR"
      System::Call 'kernel32::lstrcmpiW(w r0, w r2) i .r1'
      ${If} $1 == 0
        ; Leave a 0-byte placeholder so installSection.nsh sees ${FileExists} "$appExe"
        ; and preserves the user's KeepShortcuts preference cleanly.
        FileOpen $1 "$0\${APP_EXECUTABLE_FILENAME}" w
        ${If} $1 != ""
          FileClose $1
        ${EndIf}
      ${Else}
        ; Non-recursive RMDir only removes the folder if completely empty
        RMDir "$0"
      ${EndIf}

      synhale_clean_done:
      ClearErrors
      Pop $2
      Pop $1
      Pop $0
    FunctionEnd

    ; Hidden section executed right before Section "install":
    ;   1) Closes any running Synhale processes cleanly (covering UAC inner instances too)
    ;   2) Cleans old Synhale program files directly in place
    ;   3) Clears legacy UninstallString so installSection.nsh never spawns buggy old uninstallers
    Section "-SynhalePreInstall"
      ; In silent per-machine upgrade without admin rights, let Section "install" elevate first
      ${If} ${Silent}
      ${AndIf} $hasPerMachineInstallation == "1"
      ${AndIfNot} ${UAC_IsAdmin}
        Return
      ${EndIf}

      ${If} $synhaleExistingFound == "1"
      ${AndIf} $synhaleUpgradeFastPath == "1"
      ${AndIf} $synhaleExistingDir != ""
        !insertmacro GetDParameter $0
        ${If} $0 == ""
          StrCpy $INSTDIR "$synhaleExistingDir"
        ${EndIf}
      ${EndIf}

      Call SynhaleEnsureAppClosed

      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == ""
        ReadRegStr $1 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
        ${If} $1 != ""
        ${AndIf} $synhaleExistingDir != ""
          StrCpy $0 "$synhaleExistingDir"
        ${EndIf}
      ${EndIf}
      ${If} $0 == ""
      ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        StrCpy $0 "$INSTDIR"
      ${EndIf}

      ${If} $0 != ""
        Push "$0"
        Call SynhaleCleanKnownAppFiles
      ${EndIf}

      ; Prevent uninstallOldVersion from executing legacy Uninstall Synhale.exe,
      ; while retaining INSTALL_REGISTRY_KEY shortcut preferences for installSection.nsh.
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
      !ifdef UNINSTALL_REGISTRY_KEY_2
        DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
        DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" "QuietUninstallString"
      !endif

      ${If} $installMode == "all"
        ReadRegStr $0 HKEY_CURRENT_USER "${INSTALL_REGISTRY_KEY}" InstallLocation
        ${If} $0 != ""
        ${AndIf} ${FileExists} "$0\${UNINSTALL_FILENAME}"
        ${AndIf} ${FileExists} "$0\resources\app.asar"
          Push "$0"
          Call SynhaleCleanKnownAppFiles
        ${EndIf}
        DeleteRegKey HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY}"
        !ifdef UNINSTALL_REGISTRY_KEY_2
          DeleteRegKey HKEY_CURRENT_USER "${UNINSTALL_REGISTRY_KEY_2}"
        !endif
        DeleteRegKey HKEY_CURRENT_USER "${INSTALL_REGISTRY_KEY}"
      ${EndIf}
      ClearErrors
    SectionEnd
  !endif
!macroend

; ---------------------------------------------------------------------
; Uninstaller Safe Removal (fixes cross-drive un.atomicRMDir failure)
; ---------------------------------------------------------------------
!ifdef BUILD_UNINSTALLER
!macro customRemoveFiles
  ; Keep un.atomicRMDir / un.restoreFiles referenced under -WX (makensis warnings-as-errors)
  ${If} 0 == 1
    Push ""
    Call un.atomicRMDir
    Pop $R0
    Push ""
    Call un.restoreFiles
    Pop $R0
  ${EndIf}

  !insertmacro Synhale_IsSafeAppDir "$INSTDIR" $R0
  ${If} $R0 == "1"
    SetOutPath $TEMP
    !insertmacro Synhale_DeleteKnownFiles "$INSTDIR"
    RMDir "$INSTDIR"
  ${EndIf}
  ClearErrors
!macroend
!endif

; ---------------------------------------------------------------------
; Fallback error suppression if an external uninstall check is triggered
; ---------------------------------------------------------------------
!macro customUnInstallCheck
  ClearErrors
!macroend

!macro customUnInstallCheckCurrentUser
  ClearErrors
!macroend
